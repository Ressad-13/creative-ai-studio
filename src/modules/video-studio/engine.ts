import { clipsAround, frameAt, isPictureClip } from "./model/compose";
import type { MediaDurations, TimelineClip, TimelineState } from "./model/timeline";
import { canvasFilterSupported, drawFrame, type LayerSource } from "./render";

/**
 * Plays a timeline in the browser: one hidden <video> element per clip
 * playing (or about to), kept in sync with a master clock, every frame
 * composed on a canvas (model/compose.ts, render.ts) and the sound mixed:
 *
 * - preview: each element plays its own sound at its volume (0..1, so boosts
 *   above 0 dB are heard at the original level);
 * - export: each element goes through a WebAudio GainNode into one
 *   destination (gains above 1 are applied), recorded with the canvas.
 *
 * Elements load the signed file URLs with CORS (crossOrigin="anonymous"), so
 * the canvas stays readable (needed for the export and for grading without
 * canvas filters). Nothing is decoded or encoded on the server.
 */
export interface EngineOptions {
  canvas: HTMLCanvasElement;
  /** The signed URL of a media file (null while unknown). */
  urlFor: (mediaId: string) => Promise<string | null>;
  /** True when the media cannot be played here (skipped like a gap). */
  problemFor?: (mediaId: string) => boolean;
  onDuration?: (mediaId: string, seconds: number) => void;
  onError?: (mediaId: string, element: HTMLVideoElement) => void;
  /** Mix the sound through WebAudio into this node (export) instead of the speakers. */
  audio?: { context: AudioContext; destination: AudioNode };
  /** Time ahead of the playhead whose clips are preloaded. */
  preloadMs?: number;
  /** A hidden element that holds the media elements (so they can be inspected); none = detached. */
  host?: HTMLElement | null;
}

interface Voice {
  clipId: string;
  mediaId: string;
  element: HTMLVideoElement;
  url: string | null;
  gain: GainNode | null;
  wanted: number | null;
  requesting: boolean;
  /** Target of the last seek (a file served without range requests cannot seek: it is not retried). */
  lastSeek: number | null;
  /** A frame was decoded once (it stays drawable while the element seeks). */
  hasFrame: boolean;
}

/** Drift between a playing element and the clock before it is re-seeked. */
const PLAY_DRIFT_S = 0.25;
/** Drift tolerated while paused (scrubbing). */
const PAUSED_DRIFT_S = 0.04;

export class TimelineEngine {
  private readonly options: Required<Omit<EngineOptions, "audio" | "host">> & Pick<EngineOptions, "audio" | "host">;
  private readonly voices = new Map<string, Voice>();
  private readonly scratch: HTMLCanvasElement;
  private readonly filterSupported: boolean;
  private timeline: TimelineState = { clips: [], tracks: [], texts: [] };
  private durations: MediaDurations = {};
  private disposed = false;
  /** Set by element events: the next paused render draws again. */
  dirty = true;

  constructor(options: EngineOptions) {
    this.options = {
      problemFor: () => false,
      onDuration: () => undefined,
      onError: () => undefined,
      preloadMs: 2000,
      ...options,
    };
    this.scratch = document.createElement("canvas");
    this.filterSupported = canvasFilterSupported();
  }

  setTimeline(timeline: TimelineState, durations: MediaDurations) {
    this.timeline = timeline;
    this.durations = durations;
    this.dirty = true;
  }

  private voiceFor(clip: TimelineClip): Voice {
    const voice = this.voices.get(clip.clipId);
    if (voice && voice.mediaId === clip.mediaId) return voice;
    if (voice) this.release(voice);
    const element = document.createElement("video");
    element.crossOrigin = "anonymous";
    element.playsInline = true;
    element.preload = "auto";
    element.muted = false;
    element.dataset.clipId = clip.clipId;
    element.dataset.mediaId = clip.mediaId;
    this.options.host?.append(element);
    const created: Voice = { clipId: clip.clipId, mediaId: clip.mediaId, element, url: null, gain: null, wanted: null, requesting: false, lastSeek: null, hasFrame: false };
    const redraw = () => (this.dirty = true);
    element.addEventListener("loadeddata", () => {
      created.hasFrame = true;
      redraw();
    });
    element.addEventListener("seeked", redraw);
    element.addEventListener("play", () => (created.lastSeek = null));
    element.addEventListener("loadedmetadata", () => {
      this.options.onDuration(clip.mediaId, element.duration);
      if (created.wanted !== null) element.currentTime = created.wanted;
      created.wanted = null;
      redraw();
    });
    element.addEventListener("error", () => {
      if (element.getAttribute("src")) this.options.onError(clip.mediaId, element);
    });
    if (this.options.audio) {
      const { context, destination } = this.options.audio;
      const source = context.createMediaElementSource(element);
      created.gain = context.createGain();
      created.gain.gain.value = 0;
      source.connect(created.gain).connect(destination);
    }
    this.voices.set(clip.clipId, created);
    this.requestUrl(created);
    return created;
  }

  /** Asks for the signed URL (again while it is not known yet: the link may still be loading). */
  private requestUrl(voice: Voice) {
    if (voice.url || voice.requesting) return;
    voice.requesting = true;
    void this.options.urlFor(voice.mediaId).then(
      (url) => {
        voice.requesting = false;
        if (!url || this.disposed || this.voices.get(voice.clipId) !== voice) return;
        voice.url = url;
        voice.element.src = url;
        this.dirty = true;
      },
      () => {
        voice.requesting = false;
      },
    );
  }

  private release(voice: Voice) {
    voice.element.pause();
    voice.element.removeAttribute("src");
    voice.element.load();
    voice.element.remove();
    voice.gain?.disconnect();
    this.voices.delete(voice.clipId);
  }

  private seek(voice: Voice, seconds: number) {
    if (voice.lastSeek !== null && Math.abs(voice.lastSeek - seconds) < PAUSED_DRIFT_S) return;
    voice.lastSeek = seconds;
    if (voice.element.readyState >= 1) voice.element.currentTime = seconds;
    else voice.wanted = seconds;
  }

  /**
   * Brings the elements to `timeMs` and draws that frame. Returns `waiting`
   * when a clip on screen is not ready yet (the clock should wait).
   */
  render(timeMs: number, playing: boolean): { waiting: boolean } {
    const ctx = this.options.canvas.getContext("2d");
    if (!ctx || this.disposed) return { waiting: false };
    const { timeline, durations } = this;
    const frame = frameAt(timeline, timeMs, durations);
    const around = clipsAround(timeline, timeMs, this.options.preloadMs, durations).filter((clip) => !this.options.problemFor(clip.mediaId));
    const active = new Map<string, number>();
    for (const voice of frame.voices) active.set(voice.clip.clipId, voice.gain);
    for (const layer of frame.layers) if (!active.has(layer.clip.clipId)) active.set(layer.clip.clipId, 0);
    let waiting = false;
    let missingUrl = false;
    const keep = new Set<string>();
    for (const clip of around) {
      keep.add(clip.clipId);
      const voice = this.voiceFor(clip);
      if (!voice.url) {
        this.requestUrl(voice);
        missingUrl = true;
      }
      const element = voice.element;
      const isActive = active.has(clip.clipId) && !this.options.problemFor(clip.mediaId);
      if (!isActive) {
        // Upcoming: parked at its in point.
        if (!element.paused) element.pause();
        if (Math.abs(element.currentTime - clip.inMs / 1000) > PAUSED_DRIFT_S && !element.seeking) this.seek(voice, clip.inMs / 1000);
        if (voice.gain) voice.gain.gain.value = 0;
        continue;
      }
      const gain = active.get(clip.clipId) ?? 0;
      if (voice.gain) {
        voice.gain.gain.value = gain;
        element.volume = 1;
      } else {
        element.volume = Math.min(1, gain);
        element.muted = gain <= 0;
      }
      const target = Math.max(0, (timeMs - clip.startMs + clip.inMs) / 1000);
      const drift = Math.abs(element.currentTime - target);
      if (playing) {
        if (drift > PLAY_DRIFT_S && !element.seeking) this.seek(voice, target);
        if (element.paused && !element.ended && element.readyState >= 2) void element.play().catch(() => undefined);
        const picture = isPictureClip(timeline, clip);
        if (element.readyState < 3 && !element.ended && (picture || gain > 0) && element.getAttribute("src")) waiting = true;
        if (!element.getAttribute("src")) waiting = true;
      } else {
        if (!element.paused) element.pause();
        if (drift > PAUSED_DRIFT_S && !element.seeking) this.seek(voice, target);
      }
    }
    for (const voice of [...this.voices.values()]) if (!keep.has(voice.clipId)) this.release(voice);

    const canvas = this.options.canvas;
    if (this.scratch.width !== canvas.width || this.scratch.height !== canvas.height) {
      this.scratch.width = canvas.width;
      this.scratch.height = canvas.height;
    }
    drawFrame(ctx, frame, {
      width: canvas.width,
      height: canvas.height,
      scratch: this.scratch,
      filterSupported: this.filterSupported,
      sourceFor: (layer): LayerSource | null => {
        const voice = this.voices.get(layer.clip.clipId);
        const element = voice?.element;
        if (!element || !element.videoWidth || (element.readyState < 2 && !voice?.hasFrame)) return null;
        return { image: element, width: element.videoWidth, height: element.videoHeight };
      },
    });
    // Keep drawing until every link is known (paused renders only run when dirty).
    this.dirty = missingUrl;
    return { waiting };
  }

  /** Waits until the clips at `timeMs` can be drawn (or `timeoutMs` passed). */
  async prepare(timeMs: number, timeoutMs = 15_000): Promise<void> {
    const started = Date.now();
    for (;;) {
      this.render(timeMs, false);
      const frame = frameAt(this.timeline, timeMs, this.durations);
      const ids = new Set([...frame.layers.map((l) => l.clip.clipId), ...frame.voices.map((v) => v.clip.clipId)]);
      const ready = [...ids].every((id) => {
        const element = this.voices.get(id)?.element;
        const clip = this.timeline.clips.find((c) => c.clipId === id);
        if (clip && this.options.problemFor(clip.mediaId)) return true;
        return element !== undefined && element.readyState >= 3 && !element.seeking;
      });
      if (ready || Date.now() - started > timeoutMs || this.disposed) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  pauseAll() {
    for (const voice of this.voices.values()) voice.element.pause();
  }

  dispose() {
    this.disposed = true;
    for (const voice of [...this.voices.values()]) this.release(voice);
  }
}

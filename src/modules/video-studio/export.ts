import { TimelineEngine } from "./engine";
import type { MediaDurations, TimelineState } from "./model/timeline";
import { timelineDuration } from "./model/timeline";

/**
 * Export of the timeline in the browser, without any server encoding: the
 * timeline is played once in real time into an offscreen canvas (the same
 * composition as the preview) while WebAudio mixes the sound of every clip;
 * MediaRecorder encodes the canvas stream and the mix with a codec of the
 * browser (WebM VP9/VP8 + Opus in Chromium and Firefox, MP4 H.264 + AAC in
 * Safari). Limits, shown to the user:
 *
 * - real time: a 3-minute edit takes about 3 minutes; the tab must stay open
 *   and visible (hidden tabs throttle the frames);
 * - the format depends on the browser; the frame rate is variable;
 * - a clip that this browser cannot decode is exported as black / silence.
 *
 * WebCodecs is not used: MediaRecorder is enough for a real-time export and
 * needs no muxer library.
 */
export interface ExportSettings {
  width: number;
  height: number;
  fps: number;
  videoBitsPerSecond: number;
}

export const EXPORT_PRESETS: readonly { id: string; label: string; settings: ExportSettings }[] = [
  { id: "720p", label: "720p (1280 × 720)", settings: { width: 1280, height: 720, fps: 30, videoBitsPerSecond: 5_000_000 } },
  { id: "1080p", label: "1080p (1920 × 1080)", settings: { width: 1920, height: 1080, fps: 30, videoBitsPerSecond: 8_000_000 } },
  { id: "480p", label: "480p (854 × 480)", settings: { width: 854, height: 480, fps: 30, videoBitsPerSecond: 2_500_000 } },
];

const CANDIDATE_TYPES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
];

/** What this browser can export (null when it cannot record a canvas). */
export function exportSupport(): { mimeType: string; extension: "webm" | "mp4" } | null {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") return null;
  if (typeof HTMLCanvasElement === "undefined" || !("captureStream" in HTMLCanvasElement.prototype)) return null;
  if (typeof AudioContext === "undefined") return null;
  const mimeType = CANDIDATE_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) return null;
  return { mimeType, extension: mimeType.startsWith("video/mp4") ? "mp4" : "webm" };
}

export interface ExportProgress {
  phase: "preparing" | "recording" | "finishing";
  doneMs: number;
  totalMs: number;
  waiting: boolean;
}

export class ExportError extends Error {
  constructor(
    readonly code: "unsupported" | "unknown_length" | "empty" | "aborted" | "recorder",
    message: string,
  ) {
    super(message);
  }
}

export async function exportTimeline({
  timeline,
  durations,
  urlFor,
  problemFor,
  settings,
  onProgress,
  signal,
}: {
  timeline: TimelineState;
  durations: MediaDurations;
  urlFor: (mediaId: string) => Promise<string | null>;
  problemFor: (mediaId: string) => boolean;
  settings: ExportSettings;
  onProgress: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}): Promise<{ blob: Blob; mimeType: string; extension: string; durationMs: number }> {
  const support = exportSupport();
  if (!support) throw new ExportError("unsupported", "Ce navigateur ne sait pas enregistrer un canvas avec MediaRecorder.");
  const totalMs = timelineDuration(timeline, durations);
  if (totalMs === null) throw new ExportError("unknown_length", "La durée d'un clip est encore inconnue.");
  if (totalMs <= 0) throw new ExportError("empty", "La timeline est vide.");

  const canvas = document.createElement("canvas");
  canvas.width = settings.width;
  canvas.height = settings.height;
  const context = new AudioContext();
  const destination = context.createMediaStreamDestination();
  const engine = new TimelineEngine({ canvas, urlFor, problemFor, audio: { context, destination }, preloadMs: 3000 });
  engine.setTimeline(timeline, durations);
  const cleanup = () => {
    engine.dispose();
    void context.close().catch(() => undefined);
  };

  try {
    onProgress({ phase: "preparing", doneMs: 0, totalMs, waiting: true });
    await context.resume().catch(() => undefined);
    await engine.prepare(0);
    if (signal?.aborted) throw new ExportError("aborted", "Export annulé.");
    engine.render(0, false);

    const video = canvas.captureStream(settings.fps);
    const stream = new MediaStream([...video.getVideoTracks(), ...destination.stream.getAudioTracks()]);
    const recorder = new MediaRecorder(stream, { mimeType: support.mimeType, videoBitsPerSecond: settings.videoBitsPerSecond, audioBitsPerSecond: 160_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => event.data.size > 0 && chunks.push(event.data);
    const stopped = new Promise<void>((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = () => reject(new ExportError("recorder", "L'enregistreur du navigateur a échoué."));
    });
    recorder.start(1000);

    let time = 0;
    let last = performance.now();
    let paused = false;
    await new Promise<void>((resolve, reject) => {
      const tick = () => {
        if (signal?.aborted) {
          reject(new ExportError("aborted", "Export annulé."));
          return;
        }
        const now = performance.now();
        const dt = Math.min(100, now - last);
        last = now;
        const { waiting } = engine.render(time, true);
        if (waiting && !paused && recorder.state === "recording") {
          recorder.pause();
          paused = true;
        } else if (!waiting && paused && recorder.state === "paused") {
          recorder.resume();
          paused = false;
        }
        if (!waiting) time += dt;
        onProgress({ phase: "recording", doneMs: Math.min(time, totalMs), totalMs, waiting });
        if (time >= totalMs) {
          resolve();
          return;
        }
        // requestAnimationFrame stops in a hidden tab; a timer keeps going (slower).
        if (document.visibilityState === "hidden") setTimeout(tick, 1000 / settings.fps);
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }).catch((error) => {
      if (recorder.state !== "inactive") recorder.stop();
      throw error;
    });
    onProgress({ phase: "finishing", doneMs: totalMs, totalMs, waiting: false });
    engine.render(totalMs, false);
    engine.pauseAll();
    if (recorder.state !== "inactive") recorder.stop();
    await stopped;
    video.getTracks().forEach((track) => track.stop());
    const mimeType = recorder.mimeType || support.mimeType;
    return { blob: new Blob(chunks, { type: mimeType.split(";")[0] }), mimeType, extension: support.extension, durationMs: totalMs };
  } finally {
    cleanup();
  }
}

/** A file name for the export: "<project> (export).webm", without characters file systems refuse. */
export function exportFileName(projectName: string, extension: string): string {
  const base = projectName.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().slice(0, 80) || "Vidéo";
  return `${base} (export).${extension}`;
}

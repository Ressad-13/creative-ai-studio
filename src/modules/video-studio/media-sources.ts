import { isApiError } from "@/services/api/client";
import type { MediaApi } from "@/services/media/media-api";
import type { Media } from "@/types/media";
import type { MediaDurations } from "./model/timeline";

/**
 * What the editor knows about each media file on the timeline: its library
 * record, a signed download URL for the browser's <video> element, its length
 * and whether this browser can play it.
 *
 * The server never decodes video, so Media.duration_ms is usually null: the
 * length is read from the <video> element's metadata (a hidden probe with
 * preload="metadata", or the preview itself). Nothing is invented: a length
 * stays unknown until the browser reports a finite one.
 *
 * Problems: "missing" (deleted from the library), "network" (download link or
 * file not reachable), "decode" (this browser cannot play the format, e.g.
 * HEVC outside Safari), "blocked" (the page's Content-Security-Policy refused
 * the media request). The original file is never changed.
 */
export type MediaProblem = "missing" | "network" | "decode" | "blocked";

export interface MediaSourceInfo {
  media: Media | null;
  url: string | null;
  durationMs: number | null;
  problem: MediaProblem | null;
  loading: boolean;
}

export interface MediaSourcesSnapshot {
  infos: Readonly<Record<string, MediaSourceInfo>>;
  durations: MediaDurations;
  /** True once the browser refused a media request because of the Content-Security-Policy. */
  blockedByPolicy: boolean;
}

/** Signed links are renewed this long before they expire. */
const LINK_MARGIN_MS = 60_000;

const emptyInfo = (): MediaSourceInfo => ({ media: null, url: null, durationMs: null, problem: null, loading: true });

export class MediaSources {
  private readonly api: MediaApi;
  private readonly listeners = new Set<() => void>();
  private infos: Record<string, MediaSourceInfo> = {};
  private expires: Record<string, number> = {};
  private probes = new Map<string, HTMLVideoElement>();
  private requested = new Set<string>();
  private blockedByPolicy = false;
  private snapshot: MediaSourcesSnapshot = { infos: {}, durations: {}, blockedByPolicy: false };
  private disposed = false;
  private readonly onViolation = (event: SecurityPolicyViolationEvent) => {
    if (event.effectiveDirective !== "media-src" && event.violatedDirective !== "media-src") return;
    this.blockedByPolicy = true;
    for (const [id, info] of Object.entries(this.infos)) {
      if (info.url && event.blockedURI && info.url.startsWith(event.blockedURI)) this.update(id, { problem: "blocked" });
    }
    this.emit();
  };

  constructor(api: MediaApi) {
    this.api = api;
  }

  /** Starts listening (again: React mounts effects twice in development). */
  activate() {
    this.disposed = false;
    if (typeof document !== "undefined") document.addEventListener("securitypolicyviolation", this.onViolation);
    // Requests cut short by a previous dispose() are made again.
    for (const [id, info] of Object.entries(this.infos)) {
      if (info.loading) {
        this.requested.delete(id);
        this.ensure([id]);
      }
    }
    this.emit();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  private emit() {
    if (this.disposed) return;
    const durations: Record<string, number> = {};
    for (const [id, info] of Object.entries(this.infos)) if (info.durationMs !== null) durations[id] = info.durationMs;
    this.snapshot = { infos: { ...this.infos }, durations, blockedByPolicy: this.blockedByPolicy };
    for (const listener of this.listeners) listener();
  }

  private update(id: string, patch: Partial<MediaSourceInfo>) {
    this.infos[id] = { ...(this.infos[id] ?? emptyInfo()), ...patch };
  }

  /** Records a library item already at hand (e.g. just chosen in the picker). */
  seed(media: Media) {
    const known = this.infos[media.id];
    this.update(media.id, { media, durationMs: known?.durationMs ?? media.duration_ms ?? null });
    this.emit();
  }

  /** Loads what is missing for these media ids (record, link, length). */
  ensure(ids: readonly string[]) {
    for (const id of new Set(ids)) {
      if (this.requested.has(id)) continue;
      this.requested.add(id);
      this.update(id, { loading: true });
      void this.load(id);
    }
  }

  private async load(id: string) {
    try {
      const media = this.infos[id]?.media ?? (await this.api.get(id));
      if (this.disposed) return;
      this.update(id, { media, durationMs: this.infos[id]?.durationMs ?? media.duration_ms ?? null });
      await this.renewLink(id);
    } catch (error) {
      if (this.disposed) return;
      this.update(id, { loading: false, problem: isApiError(error) && error.status === 404 ? "missing" : "network" });
      this.emit();
      return;
    }
    const info = this.infos[id];
    if (info.durationMs === null && info.url) this.probe(id, info.url);
    else {
      this.update(id, { loading: false });
      this.emit();
    }
  }

  private async renewLink(id: string) {
    const link = await this.api.downloadLink(id);
    const expires = Date.parse(link.expires_at);
    this.expires[id] = Number.isNaN(expires) ? Date.now() + 5 * 60_000 : expires;
    this.update(id, { url: link.url });
    this.emit();
  }

  /** The signed URL, renewed first when it is about to expire. */
  async urlFor(id: string): Promise<string | null> {
    const info = this.infos[id];
    if (!info?.url) return null;
    if (this.expires[id] > 0 && this.expires[id] - LINK_MARGIN_MS < Date.now()) {
      try {
        await this.renewLink(id);
      } catch {
        return info.url;
      }
    }
    return this.infos[id].url;
  }

  /** After a playback failure that may be an expired link: renews it once. */
  async retry(id: string) {
    this.update(id, { problem: null, loading: true });
    this.emit();
    try {
      await this.renewLink(id);
      this.update(id, { loading: false });
    } catch (error) {
      this.update(id, { loading: false, problem: isApiError(error) && error.status === 404 ? "missing" : "network" });
    }
    this.emit();
  }

  /** Reads the length from a hidden <video preload="metadata">. */
  private probe(id: string, url: string) {
    if (typeof document === "undefined") return;
    const video = document.createElement("video");
    this.probes.set(id, video);
    video.preload = "metadata";
    video.muted = true;
    const done = (patch: Partial<MediaSourceInfo>) => {
      // A probe stopped by dispose() reports nothing.
      if (this.probes.get(id) !== video) return;
      video.removeAttribute("src");
      video.load();
      this.probes.delete(id);
      this.update(id, { loading: false, ...patch });
      this.emit();
    };
    video.addEventListener("loadedmetadata", () => done(finiteMs(video.duration) === null ? {} : { durationMs: finiteMs(video.duration) }), { once: true });
    video.addEventListener("error", () => done({ problem: this.problemOf(video) }), { once: true });
    video.src = url;
  }

  private problemOf(video: HTMLVideoElement): MediaProblem {
    if (this.blockedByPolicy) return "blocked";
    return video.error?.code === 2 ? "network" : "decode";
  }

  /** The preview read a length from the metadata. */
  reportDuration(id: string, seconds: number) {
    const ms = finiteMs(seconds);
    if (ms === null || this.infos[id]?.durationMs === ms) return;
    this.update(id, { durationMs: ms });
    this.emit();
  }

  /** The preview could not play this media. */
  reportError(id: string, video: HTMLVideoElement) {
    this.update(id, { problem: this.problemOf(video) });
    this.emit();
  }

  dispose() {
    this.disposed = true;
    const probes = [...this.probes.values()];
    this.probes.clear();
    for (const video of probes) {
      video.removeAttribute("src");
      video.load();
    }
    if (typeof document !== "undefined") document.removeEventListener("securitypolicyviolation", this.onViolation);
  }
}

/** Seconds from a media element as whole milliseconds, or null when not finite (live or unknown streams). */
export function finiteMs(seconds: number): number | null {
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null;
}

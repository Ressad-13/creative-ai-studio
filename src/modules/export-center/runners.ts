"use client";

import { decodeAudio } from "@/modules/audio-studio/audio-engine";
import { encodeWav } from "@/modules/audio-studio/model/dsp/wav";
import { decodeImage, renderExportBlob } from "@/modules/photo-studio/canvas-renderer";
import { exportSize } from "@/modules/photo-studio/model/export";
import { computeRenderGeometry } from "@/modules/photo-studio/model/geometry";
import { emptyEditState, fromPhotoState } from "@/modules/photo-studio/model/state";
import { exportTimeline, ExportError } from "@/modules/video-studio/export";
import { MediaSources } from "@/modules/video-studio/media-sources";
import { fromVideoState } from "@/modules/video-studio/model/timeline";
import { defaultChunkTransport } from "@/services/media/chunk-transport";
import type { MediaApi } from "@/services/media/media-api";
import { createMediaUpload } from "@/services/media/upload";
import type { ProjectsService } from "@/services/projects/projects-api";
import type { Media } from "@/types/media";
import type { Project } from "@/types/projects";
import { CancelledError, type JobContext, type JobResult } from "./model/queue";
import { fitImage, imageExtension, outputFilename, type AudioSettings, type ImageSettings, type VideoSettings } from "./model/presets";

/**
 * The real work of each kind of export, in this browser. Each runner reads
 * the source (signed download link, project state), renders, encodes and
 * returns the file; the queue (model/queue.ts) runs them one at a time.
 */

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw new CancelledError();
}

async function fetchMedia(api: MediaApi, mediaId: string, signal: AbortSignal): Promise<Blob> {
  const link = await api.downloadLink(mediaId);
  const response = await fetch(link.url, { signal, cache: "no-store" });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(response.status === 404 ? "Le fichier n'est plus dans la bibliothèque." : "Le fichier n'a pas pu être téléchargé.");
  }
  return response.blob();
}

async function renderImage(blob: Blob, state: ReturnType<typeof emptyEditState>, settings: ImageSettings, context: JobContext): Promise<Blob> {
  context.report(0.3, "Décodage");
  let decoded;
  try {
    decoded = await decodeImage(blob);
  } catch {
    throw new Error("Ce navigateur ne sait pas lire ce format d'image.");
  }
  try {
    throwIfAborted(context.signal);
    const geometry = computeRenderGeometry(state, decoded.width, decoded.height);
    const limit = exportSize(geometry.width, geometry.height);
    const wanted = fitImage(limit.width, limit.height, settings.maxEdge);
    context.report(0.6, `Rendu ${wanted.width} × ${wanted.height}`);
    return await renderExportBlob(decoded, state, { format: settings.format, quality: settings.quality, maxEdge: Math.max(wanted.width, wanted.height) });
  } finally {
    decoded.release();
  }
}

/** An image of the library, resized and re-encoded. */
export async function runImageMedia(api: MediaApi, media: Media, settings: ImageSettings, presetName: string, context: JobContext): Promise<JobResult> {
  context.report(0.05, "Téléchargement");
  const blob = await fetchMedia(api, media.id, context.signal);
  const out = await renderImage(blob, emptyEditState(), settings, context);
  return { blob: out, filename: outputFilename(media.filename, presetName, imageExtension(settings.format)) };
}

/** A photo project: the original with all its edits, at the preset's size. */
export async function runPhotoProject(service: ProjectsService, api: MediaApi, project: Project, settings: ImageSettings, presetName: string, context: JobContext): Promise<JobResult> {
  context.report(0.02, "Lecture des retouches");
  const state = fromPhotoState(await service.getPhotoState(project.id, context.signal));
  if (!state.sourceMediaId) throw new Error("Ce projet photo n'a pas encore de photo.");
  context.report(0.1, "Téléchargement de l'original");
  const blob = await fetchMedia(api, state.sourceMediaId, context.signal);
  const out = await renderImage(blob, state, settings, context);
  return { blob: out, filename: outputFilename(project.name, presetName, imageExtension(settings.format)) };
}

const formatTime = (ms: number) => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** Waits until every media of the timeline has its link and length (or a known problem). */
function waitForSources(sources: MediaSources, ids: readonly string[], signal: AbortSignal, timeoutMs = 60_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const { infos } = sources.getSnapshot();
      if (ids.every((id) => infos[id] && !infos[id].loading)) {
        done();
        resolve();
      }
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error("Les clips ont mis trop de temps à charger. Vérifie la connexion et réessaie."));
    }, timeoutMs);
    const onAbort = () => {
      done();
      reject(new CancelledError());
    };
    const unsubscribe = sources.subscribe(check);
    signal.addEventListener("abort", onAbort);
    function done() {
      clearTimeout(timer);
      unsubscribe();
      signal.removeEventListener("abort", onAbort);
    }
    check();
  });
}

/** A video project: the timeline recorded in real time at the preset's size. */
export async function runVideoProject(service: ProjectsService, api: MediaApi, project: Project, settings: VideoSettings, presetName: string, context: JobContext): Promise<JobResult> {
  context.report(null, "Lecture de la timeline");
  const timeline = fromVideoState(await service.getVideoState(project.id, context.signal));
  const ids = [...new Set(timeline.clips.map((clip) => clip.mediaId))];
  if (ids.length === 0) throw new Error("Ce projet vidéo n'a pas encore de clip.");
  const sources = new MediaSources(api);
  sources.activate();
  try {
    sources.ensure(ids);
    context.report(null, "Chargement des clips");
    await waitForSources(sources, ids, context.signal);
    const { infos, durations } = sources.getSnapshot();
    try {
      const result = await exportTimeline({
        timeline,
        durations,
        urlFor: (id) => sources.urlFor(id),
        problemFor: (id) => infos[id]?.problem != null,
        settings,
        signal: context.signal,
        onProgress: (progress) =>
          context.report(
            progress.totalMs ? progress.doneMs / progress.totalMs : null,
            progress.phase === "preparing" ? "Préparation" : progress.phase === "finishing" ? "Finalisation du fichier" : `Enregistrement ${formatTime(progress.doneMs)} / ${formatTime(progress.totalMs)}`,
          ),
      });
      return { blob: result.blob, filename: outputFilename(project.name, presetName, result.extension) };
    } catch (error) {
      if (error instanceof ExportError && error.code === "aborted") throw new CancelledError();
      throw error;
    }
  } finally {
    sources.dispose();
  }
}

/** A sound of the library, decoded and encoded as WAV at the preset's rate, depth and channels. */
export async function runAudioMedia(api: MediaApi, media: Media, settings: AudioSettings, presetName: string, context: JobContext): Promise<JobResult> {
  context.report(0.05, "Téléchargement");
  const bytes = await (await fetchMedia(api, media.id, context.signal)).arrayBuffer();
  context.report(0.3, "Décodage");
  let decoded: AudioBuffer;
  try {
    decoded = await decodeAudio(bytes);
  } catch {
    throw new Error("Ce navigateur ne sait pas lire ce format audio.");
  }
  throwIfAborted(context.signal);
  context.report(0.5, "Conversion");
  const frames = Math.max(1, Math.ceil(decoded.duration * settings.sampleRate));
  const offline = new OfflineAudioContext(settings.channels, frames, settings.sampleRate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();
  throwIfAborted(context.signal);
  context.report(0.85, "Encodage WAV");
  const channels = Array.from({ length: rendered.numberOfChannels }, (_, index) => rendered.getChannelData(index));
  const blob = new Blob([encodeWav(channels, settings.sampleRate, settings.bitDepth)], { type: "audio/wav" });
  return { blob, filename: outputFilename(media.filename, presetName, "wav") };
}

/** Saves a result to the media library (in the project it came from, if any); resolves with the new media id. */
export async function saveToLibrary(api: MediaApi, result: JobResult, projectId: string | null, context: JobContext): Promise<string | undefined> {
  const file = new File([result.blob], result.filename, { type: result.blob.type || "application/octet-stream" });
  const upload = createMediaUpload(file, { api, transport: defaultChunkTransport(), projectId: projectId ?? undefined });
  const unsubscribe = upload.subscribe(() => {
    const snapshot = upload.getSnapshot();
    if (snapshot.phase === "uploading") context.report(1, `Enregistrement dans la bibliothèque ${Math.round((snapshot.sentBytes / Math.max(1, snapshot.size)) * 100)} %`);
  });
  try {
    await upload.start();
  } finally {
    unsubscribe();
  }
  const snapshot = upload.getSnapshot();
  if (snapshot.phase !== "done") throw new Error(snapshot.error?.message ?? "L'envoi a échoué.");
  return snapshot.media?.id;
}

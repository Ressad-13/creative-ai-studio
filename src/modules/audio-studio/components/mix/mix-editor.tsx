"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, IconButton } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import type { MediaApi } from "@/services/media/media-api";
import type { Media } from "@/types/media";
import { MixPlayer } from "../../mix-engine";
import {
  addClip,
  addTrack,
  audibleTrackIds,
  clipEndMs,
  clipLengthMs,
  clipsOfTrack,
  fitClipFades,
  MAX_TRACKS,
  mixDurationMs,
  moveClip,
  removeClip,
  sortTracks,
  updateTrack,
  type AudioMix,
  type MixClip,
} from "../../model/mix";
import { formatTime } from "../../model/operations";
import { clampGain } from "../../model/operations";
import { mixOf, trimmedRange, type AudioEditState } from "../../model/state";
import { loadRecording, usableDurationMs, useRecordings, type RecordingStatus } from "../../use-recordings";
import { AudioIcon } from "../audio-icons";
import { AudioSourcePicker } from "../audio-source-picker";
import { MixInspector, type MixSelection } from "./mix-inspector";
import { UploadQueueList } from "@/modules/media/components/upload-queue-list";
import { useSaveAudio } from "../../use-save-audio";
import { ExportPanel } from "./export-panel";
import { MasterPanel } from "./master-panel";
import { MicRecorder } from "./mic-recorder";
import { MiniWaveform } from "./mini-waveform";

export interface MixEditorProps {
  api: MediaApi;
  projectId: string;
  projectName: string;
  state: AudioEditState;
  disabled: boolean;
  preview: (state: AudioEditState) => void;
  commit: (state: AudioEditState) => void;
  cancelPreview: () => void;
  /** The project's recording (single-recording editor), offered as a clip with its trim, gain and fades. */
  source: { mediaId: string; durationMs: number } | null;
}

const MIN_PX_PER_S = 2;
const MAX_PX_PER_S = 400;
const NUDGE_MS = 100;
const newId = () => globalThis.crypto.randomUUID();

export function MixEditor({ api, projectId, projectName, state, disabled, preview, commit, cancelPreview, source }: MixEditorProps) {
  const mix = mixOf(state);
  const [selection, setSelection] = useState<MixSelection>(null);
  const [pxPerSecond, setPxPerSecond] = useState(40);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const playerRef = useRef<MixPlayer | null>(null);
  const { queue, items: uploads, saveFile } = useSaveAudio(api, projectId);
  const mediaIds = useMemo(() => mix.clips.map((clip) => clip.mediaId), [mix.clips]);
  const recordings = useRecordings(api, mediaIds, attempt);
  const buffers = useMemo(() => {
    const map = new Map<string, AudioBuffer>();
    for (const [id, status] of recordings) if (status.status === "ready") map.set(id, status.loaded.recording.buffer);
    return map;
  }, [recordings]);
  const allLoaded = [...recordings.values()].every((status) => status.status === "ready");
  const failed = [...recordings.values()].filter((status) => status.status === "error").length;
  const durationMs = mixDurationMs(mix);
  const timelineMs = Math.max(durationMs + 5000, 15_000);
  const pxPerMs = pxPerSecond / 1000;
  const tracks = sortTracks(mix.tracks);
  const audible = audibleTrackIds(mix);
  const selectedClip = selection?.kind === "clip" ? mix.clips.find((clip) => clip.id === selection.id) : undefined;

  const commitMix = useCallback((next: AudioMix) => commit({ ...state, mix: next }), [commit, state]);
  const previewMix = (next: AudioMix) => preview({ ...state, mix: next });

  const stopPlayback = useCallback(() => {
    const player = playerRef.current;
    if (player?.playing) setPlayheadMs(Math.round(player.stop()));
    setPlaying(false);
  }, []);

  const start = async (fromMs: number) => {
    setProblem(null);
    try {
      playerRef.current ??= new MixPlayer();
      await playerRef.current.play(mix, buffers, fromMs, () => {
        setPlaying(false);
        setPlayheadMs(mixDurationMs(mix));
      });
      setPlayheadMs(Math.round(playerRef.current.positionMs()));
      setPlaying(playerRef.current.playing);
    } catch {
      setPlaying(false);
      setProblem("Ce navigateur n'a pas pu lancer la lecture. Réessaie, ou vérifie que la page a le droit de jouer du son.");
    }
  };

  // Playhead while playing.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const player = playerRef.current;
      if (player?.playing) setPlayheadMs(Math.round(player.positionMs()));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  // An edit while playing restarts the preview from where it is.
  const mixKey = JSON.stringify(mix) + `:${buffers.size}`;
  const lastKey = useRef(mixKey);
  useEffect(() => {
    if (lastKey.current === mixKey) return;
    lastKey.current = mixKey;
    if (!playing) return;
    const position = playerRef.current?.stop() ?? playheadMs;
    void start(position);
  });
  useEffect(() => () => void playerRef.current?.stop(), []);

  const togglePlay = () => (playing ? stopPlayback() : void start(playheadMs));
  const seek = (ms: number) => {
    const value = Math.max(0, Math.min(timelineMs, Math.round(ms)));
    if (playing) {
      playerRef.current?.stop();
      void start(value);
    } else setPlayheadMs(value);
  };

  /** The track new clips go to: the selected one, the selected clip's, else the first (created when there is none). */
  const targetTrack = (current: AudioMix): { mix: AudioMix; trackId: string } | null => {
    const selected = selection?.kind === "track" ? selection.id : selectedClip?.trackId;
    if (selected && current.tracks.some((track) => track.id === selected)) return { mix: current, trackId: selected };
    const first = sortTracks(current.tracks)[0];
    if (first) return { mix: current, trackId: first.id };
    const id = newId();
    const created = addTrack(current, id, "Piste 1");
    return created ? { mix: created, trackId: id } : null;
  };

  const addMediaClip = (media: Media | { id: string }, lengthMs: number, extra: Partial<MixClip> = {}) => {
    const target = targetTrack(mix);
    if (!target || lengthMs <= 0) return;
    const end = clipsOfTrack(target.mix, target.trackId).reduce((latest, clip) => Math.max(latest, clipEndMs(clip)), 0);
    const clip = fitClipFades({
      id: newId(),
      trackId: target.trackId,
      mediaId: media.id,
      startMs: end,
      inMs: 0,
      outMs: lengthMs,
      gainDb: 0,
      fadeInMs: 0,
      fadeOutMs: 0,
      ...extra,
    });
    const next = addClip(target.mix, clip);
    if (!next) {
      setProblem("Le clip n'a pas pu être ajouté : un mix contient au maximum 500 clips.");
      return;
    }
    commitMix(next);
    setSelection({ kind: "clip", id: clip.id });
  };

  const addSourceClip = () => {
    if (!source) return;
    const { startMs, endMs } = trimmedRange(state, source.durationMs);
    addMediaClip({ id: source.mediaId }, endMs - startMs, {
      inMs: startMs,
      outMs: endMs,
      gainDb: clampGain(state.gainDb),
      fadeInMs: state.fade.inMs,
      fadeOutMs: state.fade.outMs,
    });
  };

  const addFromLibrary = async (media: Media) => {
    setPicking(false);
    setProblem(null);
    try {
      const loaded = await loadRecording(api, media.id);
      addMediaClip(media, usableDurationMs(loaded));
    } catch {
      setProblem(`« ${media.filename} » n'a pas pu être chargé ou décodé par ce navigateur : il n'a pas été ajouté.`);
    }
  };

  const newTrack = () => {
    const id = newId();
    const next = addTrack(mix, id, `Track ${mix.tracks.length + 1}`);
    if (!next) return;
    commitMix(next);
    setSelection({ kind: "track", id });
  };

  // --- Clip dragging -------------------------------------------------------
  const drag = useRef<{
    id: string;
    x: number;
    startMs: number;
    moved: boolean;
    pointerId: number;
  } | null>(null);
  const onClipPointerDown = (event: PointerEvent<HTMLButtonElement>, clip: MixClip) => {
    if (disabled || event.button !== 0) return;
    drag.current = {
      id: clip.id,
      x: event.clientX,
      startMs: clip.startMs,
      moved: false,
      pointerId: event.pointerId,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onClipPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.x;
    if (!current.moved && Math.abs(dx) < 4) return;
    current.moved = true;
    previewMix(moveClip(mix, current.id, current.startMs + dx / pxPerMs));
  };
  const onClipPointerUp = (event: PointerEvent<HTMLButtonElement>, clip: MixClip) => {
    const current = drag.current;
    drag.current = null;
    if (!current || current.pointerId !== event.pointerId) return;
    if (current.moved) commitMix(moveClip(mix, clip.id, current.startMs + (event.clientX - current.x) / pxPerMs));
    else setSelection({ kind: "clip", id: clip.id });
  };
  const onClipKeyDown = (event: KeyboardEvent<HTMLButtonElement>, clip: MixClip) => {
    if (disabled) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const step = (event.shiftKey ? 10 : 1) * NUDGE_MS * (event.key === "ArrowLeft" ? -1 : 1);
      commitMix(moveClip(mix, clip.id, clip.startMs + step));
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      commitMix(removeClip(mix, clip.id));
      setSelection(null);
    } else if (event.key === "Escape" && drag.current) {
      drag.current = null;
      cancelPreview();
    }
  };

  const laneWidth = Math.round(timelineMs * pxPerMs);

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]" data-testid="mix-editor">
      <div className="flex min-w-0 flex-col gap-3">
        <div role="toolbar" aria-label="Mix" className="flex flex-wrap items-center gap-2">
          <Button variant="primary" className="min-w-28" disabled={mix.clips.length === 0 || !allLoaded} onClick={togglePlay}>
            {playing ? <AudioIcon name="stop" size={18} /> : <Icon name="play" size={18} />}
            {playing ? "Arrêter le mix" : "Lire le mix"}
          </Button>
          <Button variant="secondary" disabled={disabled || mix.tracks.length >= MAX_TRACKS} onClick={newTrack}>
            <Icon name="plus" size={18} />
            Ajouter une piste
          </Button>
          <IconButton
            label="Dézoomer la timeline"
            disabled={pxPerSecond <= MIN_PX_PER_S}
            onClick={() => setPxPerSecond((value) => Math.max(MIN_PX_PER_S, value / 2))}
          >
            <AudioIcon name="zoomOut" size={18} />
          </IconButton>
          <IconButton
            label="Zoomer la timeline"
            disabled={pxPerSecond >= MAX_PX_PER_S}
            onClick={() => setPxPerSecond((value) => Math.min(MAX_PX_PER_S, value * 2))}
          >
            <AudioIcon name="zoomIn" size={18} />
          </IconButton>
          <span className="ml-auto font-mono text-sm text-fg-muted tabular-nums" data-testid="mix-playhead">
            <span className="sr-only">Position dans le mix </span>
            {formatTime(playheadMs, 2)} / {formatTime(durationMs, 2)}
          </span>
        </div>

        {problem && (
          <Alert tone="warning" title="Mix">
            {problem}
          </Alert>
        )}
        {failed > 0 && (
          <Alert tone="warning" title="Certains enregistrements du mix n'ont pas pu être chargés">
            {failed} enregistrement{failed === 1 ? "" : "s"} n&apos;{failed === 1 ? "a" : "ont"} pas pu être téléchargé{failed === 1 ? "" : "s"} ou décodé{failed === 1 ? "" : "s"} ici ; leurs clips restent muets.{" "}
            <button type="button" className="min-h-11 underline" onClick={() => setAttempt((value) => value + 1)}>
              Réessayer
            </button>
          </Alert>
        )}

        <label className="flex flex-col gap-1 text-sm text-fg">
          <span className="sr-only">Position dans le mix</span>
          <input
            type="range"
            min={0}
            max={timelineMs}
            step={10}
            value={Math.min(playheadMs, timelineMs)}
            aria-label="Position dans le mix"
            aria-valuetext={formatTime(playheadMs, 2)}
            onChange={(event) => seek(Number(event.target.value))}
            className="h-11 w-full cursor-pointer accent-[var(--accent)]"
          />
        </label>

        {tracks.length === 0 ? (
          <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-line p-4 text-sm text-fg-muted">
            <p>Le mix est vide. Ajoute une piste, puis des clips : l&apos;enregistrement monté, un fichier de ta bibliothèque, ou une nouvelle prise au micro.</p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-line bg-surface" data-testid="mix-timeline">
            <div className="relative" style={{ width: `max(100%, ${laneWidth}px)` }}>
              <div aria-hidden className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-accent" style={{ left: `${playheadMs * pxPerMs}px` }} />
              <ul aria-label="Pistes" className="flex flex-col">
                {tracks.map((track, index) => {
                  const name = track.name ?? `Piste ${index + 1}`;
                  const selected = selection?.kind === "track" && selection.id === track.id;
                  return (
                    <li key={track.id} className="border-b border-line last:border-b-0">
                      <div className="sticky left-0 flex w-full max-w-[100vw] items-center gap-1 px-2 pt-1 sm:max-w-md">
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setSelection({ kind: "track", id: track.id })}
                          className="min-h-11 min-w-0 flex-1 truncate rounded-md px-2 text-left text-sm font-medium text-fg hover:bg-surface-raised aria-pressed:bg-surface-raised aria-pressed:text-accent"
                        >
                          {name}
                          {!audible.has(track.id) && <span className="ml-2 text-xs font-normal text-fg-subtle">(inaudible)</span>}
                        </button>
                        <Button
                          variant={track.muted ? "primary" : "ghost"}
                          size="iconSm"
                          className="size-11"
                          aria-pressed={track.muted}
                          aria-label={`Couper ${name}`}
                          title="Couper le son"
                          disabled={disabled}
                          onClick={() =>
                            commitMix(
                              updateTrack(mix, track.id, {
                                muted: !track.muted,
                              }),
                            )
                          }
                        >
                          M
                        </Button>
                        <Button
                          variant={track.solo ? "primary" : "ghost"}
                          size="iconSm"
                          className="size-11"
                          aria-pressed={track.solo}
                          aria-label={`Solo ${name}`}
                          title="Solo"
                          disabled={disabled}
                          onClick={() => commitMix(updateTrack(mix, track.id, { solo: !track.solo }))}
                        >
                          S
                        </Button>
                      </div>
                      <div
                        className={cn("relative mx-0 my-1 h-16", !audible.has(track.id) && "opacity-50")}
                        onClick={(event) => {
                          if (event.target !== event.currentTarget) return;
                          const box = event.currentTarget.getBoundingClientRect();
                          seek((event.clientX - box.left) / pxPerMs);
                        }}
                      >
                        {clipsOfTrack(mix, track.id).map((clip) => (
                          <ClipBlock
                            key={clip.id}
                            clip={clip}
                            trackName={name}
                            pxPerMs={pxPerMs}
                            status={recordings.get(clip.mediaId)}
                            selected={selection?.kind === "clip" && selection.id === clip.id}
                            disabled={disabled}
                            onPointerDown={(event) => onClipPointerDown(event, clip)}
                            onPointerMove={onClipPointerMove}
                            onPointerUp={(event) => onClipPointerUp(event, clip)}
                            onPointerCancel={() => {
                              drag.current = null;
                              cancelPreview();
                            }}
                            onKeyDown={(event) => onClipKeyDown(event, clip)}
                          />
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
        <p className="text-xs text-fg-subtle">
          Fais glisser un clip, ou sélectionne-le et utilise les flèches (Maj pour des pas de 1 s), pour le déplacer ; Suppr le retire. Le mix est calculé dans ce navigateur (Web
          Audio) ; les fichiers d&apos;origine ne changent jamais.
        </p>

        <section aria-labelledby="mix-add-title" className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4">
          <h2 id="mix-add-title" className="text-sm font-semibold text-fg">
            Ajouter du son
          </h2>
          <div className="flex flex-wrap gap-2">
            {source && (
              <Button variant="secondary" disabled={disabled} onClick={addSourceClip}>
                <AudioIcon name="waveform" size={18} />
                Ajouter l&apos;enregistrement monté
              </Button>
            )}
            <Button variant="secondary" disabled={disabled} aria-expanded={picking} onClick={() => setPicking((value) => !value)}>
              <Icon name="library" size={18} />
              Depuis la bibliothèque
            </Button>
          </div>
          {picking && (
            <AudioSourcePicker
              api={api}
              projectId={projectId}
              currentMediaId={null}
              disabled={disabled}
              title="Ajouter un clip"
              description="Le fichier est ajouté à la fin de la piste sélectionnée. L'original ne change jamais."
              chooseVerb="Ajouter"
              onCancel={() => setPicking(false)}
              onChoose={(media) => void addFromLibrary(media)}
            />
          )}
          <MicRecorder disabled={disabled} saveFile={saveFile} onSaved={(media, lengthMs) => addMediaClip(media, lengthMs)} />
          {uploads.length > 0 && (
            <UploadQueueList
              items={uploads}
              onPause={(id) => queue.pause(id)}
              onResume={(id) => queue.resume(id)}
              onCancel={(id) => void queue.cancel(id)}
              onClearFinished={() => queue.clearFinished()}
            />
          )}
        </section>
      </div>
      <aside className="flex min-w-0 flex-col gap-4">
        <MixInspector
          mix={mix}
          selection={selection}
          onSelect={setSelection}
          playheadMs={playheadMs}
          disabled={disabled}
          previewMix={previewMix}
          commitMix={commitMix}
          newId={newId}
          lengthOf={(mediaId) => {
            const status = recordings.get(mediaId);
            return status?.status === "ready" ? usableDurationMs(status.loaded) : null;
          }}
        />
        <MasterPanel mix={mix} buffers={buffers} ready={allLoaded} disabled={disabled} previewMix={previewMix} commitMix={commitMix} />
        <ExportPanel projectName={projectName} mix={mix} buffers={buffers} ready={allLoaded} disabled={disabled} saveFile={saveFile} />
      </aside>
    </div>
  );
}

function ClipBlock({
  clip,
  trackName,
  pxPerMs,
  status,
  selected,
  disabled,
  ...handlers
}: {
  clip: MixClip;
  trackName: string;
  pxPerMs: number;
  status: RecordingStatus | undefined;
  selected: boolean;
  disabled: boolean;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerCancel: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const width = Math.max(12, clipLengthMs(clip) * pxPerMs);
  const name = status?.status === "ready" ? (status.loaded.media?.filename ?? "Enregistrement") : status?.status === "error" ? "Indisponible" : "Chargement…";
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`Clip ${name} sur ${trackName}, de ${formatTime(clip.startMs, 2)} à ${formatTime(clipEndMs(clip), 2)}`}
      aria-disabled={disabled || undefined}
      {...handlers}
      className={cn(
        "absolute inset-y-0 touch-none overflow-hidden rounded-md border text-left text-xs select-none",
        "border-line-strong bg-surface-raised text-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)]",
        "aria-pressed:border-accent aria-pressed:ring-2 aria-pressed:ring-accent",
        status?.status === "error" && "border-dashed text-fg-subtle",
      )}
      style={{ left: `${clip.startMs * pxPerMs}px`, width: `${width}px` }}
    >
      {status?.status === "ready" && <MiniWaveform peaks={status.loaded.recording.peaks} fromMs={clip.inMs} toMs={clip.outMs} columns={width / 2} />}
      <span className="relative block truncate px-1.5 pt-0.5 font-medium text-fg">{name}</span>
    </button>
  );
}

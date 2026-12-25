"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/lib/cn";
import {
  clampMove,
  clipEnd,
  clipLength,
  clipSpan,
  describeDuration,
  displayEnd,
  formatTimecode,
  msToPx,
  pxToMs,
  snapCandidates,
  snapMove,
  snapTime,
  tickStepMs,
  trimEndTo,
  trimStartTo,
  isAudioTrack,
  trackLabel,
  trackName,
  visibleTracks,
  type MediaDurations,
  type MediaKind,
  type TextLayer,
  type TimelineClip,
  type TimelineState,
  type TrimValues,
} from "../model/timeline";

export const TRACK_HEIGHT = 56;
const RULER_HEIGHT = 32;
const TEXT_LANE_HEIGHT = 44;
const LABEL_WIDTH = 48;
/** Distance in pixels within which a dragged edge snaps. */
const SNAP_PX = 8;
/** A pointer has to move this far before a press becomes a drag. */
const DRAG_THRESHOLD_PX = 4;
/** Keyboard steps: arrows move by 100 ms, with Shift by 1 s. */
export const KEY_STEP_MS = 100;
export const KEY_STEP_LARGE_MS = 1000;

interface TimelineViewProps {
  timeline: TimelineState;
  durations: MediaDurations;
  nameOf: (mediaId: string) => string;
  /** Kind of a clip's media (audio media stay on audio tracks). */
  kindOf: (clip: TimelineClip) => MediaKind;
  selectedTrack: number | null;
  onSelectTrack: (track: number) => void;
  selectedTextId: string | null;
  onSelectText: (textId: string | null) => void;
  onMoveText: (text: TextLayer, startMs: number) => void;
  hasProblem: (mediaId: string) => boolean;
  selectedId: string | null;
  onSelect: (clipId: string | null) => void;
  playheadMs: number;
  onSeek: (ms: number) => void;
  /** Keeps the playhead in view (while playing). */
  follow: boolean;
  pxPerSecond: number;
  snapping: boolean;
  disabled: boolean;
  onMove: (clip: TimelineClip, startMs: number, track: number) => void;
  onTrim: (clip: TimelineClip, values: TrimValues) => void;
}

type DragKind = "move" | "start" | "end";

interface DragState {
  clipId: string;
  kind: DragKind;
  pointerId: number;
  x: number;
  y: number;
  moved: boolean;
  /** The dragged clip as it would be after the drop. */
  preview: TimelineClip | null;
}

export const clipElementId = (clipId: string) => `clip-${clipId}`;

/** Focuses a clip again after a re-render that moved it (e.g. to another track). */
export function refocusClip(clipId: string, part: "body" | DragKind = "body") {
  requestAnimationFrame(() => {
    const id = part === "body" || part === "move" ? clipElementId(clipId) : `${clipElementId(clipId)}-${part}`;
    document.getElementById(id)?.focus({ preventScroll: false });
  });
}

/**
 * The multitrack timeline: a ruler (seek by tap, drag or keyboard), tracks
 * 0..n with clips placed by start time, the playhead, and for the selected
 * clip two trim handles. A selected clip is dragged to move it (horizontally:
 * time, vertically: track) with snapping; an unselected clip is selected by a
 * tap so that swiping still scrolls the timeline on touch screens. Every
 * pointer action has a keyboard equivalent.
 */
export function TimelineView(props: TimelineViewProps) {
  const { timeline, durations, nameOf, kindOf, hasProblem, selectedId, onSelect, playheadMs, onSeek, follow, pxPerSecond, snapping, disabled, onMove, onTrim } = props;
  const { selectedTrack, onSelectTrack, selectedTextId, onSelectText, onMoveText } = props;
  const [textDrag, setTextDrag] = useState<{ textId: string; pointerId: number; x: number; moved: boolean; startMs: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const suppressClick = useRef(false);
  const [viewWidth, setViewWidth] = useState(360);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setViewWidth(element.clientWidth));
    observer.observe(element);
    setViewWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);

  const shown: TimelineState = drag?.preview ? { ...timeline, clips: timeline.clips.map((clip) => (clip.clipId === drag.clipId ? drag.preview! : clip)) } : timeline;
  const rows = visibleTracks(shown, { extra: drag?.preview?.track ?? null });
  /** The track `steps` rows away from `track` in the shown rows (clamped to them). */
  const rowStep = (track: number, steps: number) => {
    const index = rows.indexOf(track);
    return rows[Math.max(0, Math.min(rows.length - 1, (index === -1 ? 0 : index) + steps))];
  };
  const endMs = displayEnd(shown, durations);
  const contentMs = Math.max(endMs + 10_000, pxToMs(viewWidth - LABEL_WIDTH, pxPerSecond), playheadMs + 2000);
  const contentWidth = Math.ceil(msToPx(contentMs, pxPerSecond));
  const playheadX = msToPx(playheadMs, pxPerSecond);

  // Keep the playhead visible while playing.
  useEffect(() => {
    const element = scroller.current;
    if (!follow || !element) return;
    const x = LABEL_WIDTH + playheadX;
    if (x > element.scrollLeft + element.clientWidth - 24 || x < element.scrollLeft + LABEL_WIDTH) {
      element.scrollLeft = Math.max(0, x - LABEL_WIDTH - element.clientWidth * 0.25);
    }
  }, [follow, playheadX]);

  // --- Ruler (seek) ----------------------------------------------------------

  const seekFromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    onSeek(Math.max(0, pxToMs(event.clientX - rect.left, pxPerSecond)));
  };

  const onRulerKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? KEY_STEP_LARGE_MS : KEY_STEP_MS;
    const moves: Record<string, number | undefined> = {
      ArrowLeft: playheadMs - step,
      ArrowRight: playheadMs + step,
      Home: 0,
      End: endMs,
    };
    const target = moves[event.key];
    if (target === undefined) return;
    event.preventDefault();
    onSeek(Math.max(0, target));
  };

  // --- Clips (drag) -----------------------------------------------------------

  const previewFor = (clip: TimelineClip, kind: DragKind, dx: number, dy: number): TimelineClip | null => {
    const deltaMs = pxToMs(dx, pxPerSecond);
    const threshold = snapping ? pxToMs(SNAP_PX, pxPerSecond) : -1;
    const candidates = snapping ? snapCandidates(timeline, durations, { excludeClipId: clip.clipId, playheadMs }) : [];
    if (kind === "move") {
      const snapped = snapMove(clip.startMs + deltaMs, clipLength(clip, durations), candidates, threshold);
      const moved = clampMove(clip, durations, snapped.startMs, rowStep(clip.track, Math.round(dy / TRACK_HEIGHT)), kindOf(clip));
      return { ...clip, ...moved };
    }
    if (kind === "start") {
      const values = trimStartTo(clip, snapTime(clip.startMs + deltaMs, candidates, threshold).value, durations);
      return { ...clip, inMs: values.inMs, outMs: values.outMs, startMs: values.startMs ?? clip.startMs };
    }
    const end = clipEnd(clip, durations);
    if (end === null) return null;
    const values = trimEndTo(clip, snapTime(end + deltaMs, candidates, threshold).value, durations);
    return { ...clip, outMs: values.outMs };
  };

  const startDrag = (event: PointerEvent<HTMLElement>, clip: TimelineClip, kind: DragKind) => {
    if (disabled || event.button !== 0) return;
    // Touch: only the selected clip is dragged, so a swipe elsewhere scrolls the timeline.
    if (kind === "move" && event.pointerType !== "mouse" && clip.clipId !== selectedId) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ clipId: clip.clipId, kind, pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false, preview: null });
    if (kind !== "move") event.stopPropagation();
  };

  const moveDrag = (event: PointerEvent<HTMLElement>) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) < DRAG_THRESHOLD_PX && Math.abs(dy) < DRAG_THRESHOLD_PX) return;
    const clip = timeline.clips.find((item) => item.clipId === drag.clipId);
    if (!clip) return setDrag(null);
    setDrag({ ...drag, moved: true, preview: previewFor(clip, drag.kind, dx, dy) });
  };

  const endDrag = (event: PointerEvent<HTMLElement>, cancelled = false) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const clip = timeline.clips.find((item) => item.clipId === drag.clipId);
    setDrag(null);
    if (!drag.moved || !clip) return;
    suppressClick.current = true;
    if (cancelled || !drag.preview) return;
    const next = drag.preview;
    if (drag.kind === "move") {
      if (next.startMs !== clip.startMs || next.track !== clip.track) onMove(clip, next.startMs, next.track);
      onSelect(clip.clipId);
    } else if (next.inMs !== clip.inMs || next.outMs !== clip.outMs || next.startMs !== clip.startMs) {
      onTrim(clip, drag.kind === "start" ? { inMs: next.inMs, outMs: next.outMs, startMs: next.startMs } : { inMs: next.inMs, outMs: next.outMs });
    }
  };

  const onClipKey = (event: KeyboardEvent<HTMLButtonElement>, clip: TimelineClip) => {
    if (disabled || event.altKey || event.metaKey || event.ctrlKey) return;
    const step = event.shiftKey ? KEY_STEP_LARGE_MS : KEY_STEP_MS;
    let target: { startMs: number; track: number } | null = null;
    const kind = kindOf(clip);
    if (event.key === "ArrowLeft") target = clampMove(clip, durations, clip.startMs - step, clip.track, kind);
    if (event.key === "ArrowRight") target = clampMove(clip, durations, clip.startMs + step, clip.track, kind);
    if (event.key === "ArrowUp") target = clampMove(clip, durations, clip.startMs, rowStep(clip.track, -1), kind);
    if (event.key === "ArrowDown") target = clampMove(clip, durations, clip.startMs, rowStep(clip.track, 1), kind);
    if (!target) return;
    event.preventDefault();
    onSelect(clip.clipId);
    if (target.startMs !== clip.startMs || target.track !== clip.track) {
      onMove(clip, target.startMs, target.track);
      refocusClip(clip.clipId);
    }
  };

  const onHandleKey = (event: KeyboardEvent<HTMLButtonElement>, clip: TimelineClip, kind: "start" | "end") => {
    if (disabled || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    const step = (event.shiftKey ? KEY_STEP_LARGE_MS : KEY_STEP_MS) * (event.key === "ArrowLeft" ? -1 : 1);
    if (kind === "start") {
      const values = trimStartTo(clip, clip.startMs + step, durations);
      if (values.inMs !== clip.inMs) onTrim(clip, values);
    } else {
      const end = clipEnd(clip, durations);
      if (end === null) return;
      const values = trimEndTo(clip, end + step, durations);
      if (values.outMs !== clip.outMs) onTrim(clip, values);
    }
    refocusClip(clip.clipId, kind);
  };

  const step = tickStepMs(pxPerSecond);
  const ticks: number[] = [];
  for (let time = 0; time <= contentMs; time += step) ticks.push(time);

  return (
    <div className="relative min-w-0 rounded-lg border border-line bg-surface">
      <p id="timeline-help" className="sr-only">
        Les flèches déplacent le clip sélectionné de 0,1 seconde (avec Maj, 1 seconde) ; haut et bas changent sa piste. Sur une poignée de coupe, gauche et droite coupent
        le clip. S coupe à la tête de lecture, Suppr retire le clip.
      </p>
      <div ref={scroller} className="overflow-x-auto overscroll-x-contain" data-testid="timeline">
        <div className="relative" style={{ width: contentWidth + LABEL_WIDTH }}>
          <div className="sticky top-0 z-20 flex" style={{ height: RULER_HEIGHT }}>
            <div className="sticky left-0 z-30 shrink-0 border-r border-b border-line bg-surface" style={{ width: LABEL_WIDTH }} />
            <div
              role="slider"
              tabIndex={0}
              aria-label="Tête de lecture"
              aria-valuemin={0}
              aria-valuemax={Math.round(Math.max(endMs, playheadMs))}
              aria-valuenow={Math.round(playheadMs)}
              aria-valuetext={formatTimecode(playheadMs)}
              data-testid="timeline-ruler"
              className="relative flex-1 cursor-pointer touch-none border-b border-line bg-surface-raised select-none"
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                seekFromPointer(event);
              }}
              onPointerMove={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) seekFromPointer(event);
              }}
              onKeyDown={onRulerKey}
            >
              {ticks.map((time) => (
                <span key={time} className="absolute top-0 h-full border-l border-line-strong/60 pl-1 text-[0.6875rem] leading-8 text-fg-subtle tabular-nums" style={{ left: msToPx(time, pxPerSecond) }}>
                  {formatTimecode(time).replace(/\.0$/, "")}
                </span>
              ))}
            </div>
          </div>

          {timeline.texts.length > 0 && (
            <div role="group" aria-label="Textes" className="flex border-b border-line" style={{ height: TEXT_LANE_HEIGHT }}>
              <div className="sticky left-0 z-10 flex shrink-0 items-center justify-center border-r border-line bg-surface text-xs font-medium text-fg-muted" style={{ width: LABEL_WIDTH }} aria-hidden>
                T
              </div>
              <div className="relative flex-1">
                {timeline.texts.map((text) => {
                  const preview = textDrag?.textId === text.textId && textDrag.moved ? textDrag.startMs : text.startMs;
                  const selected = text.textId === selectedTextId;
                  const label = `${text.kind === "subtitle" ? "Sous-titre" : "Titre"} “${text.text.slice(0, 40)}”, à partir de ${formatTimecode(text.startMs)}, ${describeDuration(text.durationMs)}`;
                  return (
                    <button
                      key={text.textId}
                      type="button"
                      aria-label={label}
                      aria-pressed={selected}
                      aria-keyshortcuts="ArrowLeft ArrowRight Delete"
                      data-testid="timeline-text"
                      data-text-id={text.textId}
                      className={cn(
                        "absolute top-1 bottom-1 overflow-hidden rounded-md border px-1.5 text-left text-[0.6875rem] whitespace-nowrap select-none",
                        text.kind === "subtitle" ? "border-info/50 bg-info/15" : "border-success/50 bg-success/15",
                        selected && "z-10 ring-2 ring-accent",
                        selected && !disabled ? "cursor-grab touch-none" : "touch-pan-x touch-pan-y",
                      )}
                      style={{ left: msToPx(preview, pxPerSecond), width: Math.max(8, msToPx(text.durationMs, pxPerSecond)) }}
                      onPointerDown={(event) => {
                        if (disabled || event.button !== 0 || (event.pointerType !== "mouse" && !selected)) return;
                        event.currentTarget.setPointerCapture(event.pointerId);
                        setTextDrag({ textId: text.textId, pointerId: event.pointerId, x: event.clientX, moved: false, startMs: text.startMs });
                      }}
                      onPointerMove={(event) => {
                        if (!textDrag || textDrag.pointerId !== event.pointerId) return;
                        const dx = event.clientX - textDrag.x;
                        if (!textDrag.moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
                        const candidates = snapping ? snapCandidates(timeline, durations, { playheadMs }) : [];
                        const threshold = snapping ? pxToMs(SNAP_PX, pxPerSecond) : -1;
                        const snapped = snapMove(text.startMs + pxToMs(dx, pxPerSecond), text.durationMs, candidates, threshold);
                        setTextDrag({ ...textDrag, moved: true, startMs: snapped.startMs });
                      }}
                      onPointerUp={(event) => {
                        if (!textDrag || textDrag.pointerId !== event.pointerId) return;
                        setTextDrag(null);
                        if (textDrag.moved) {
                          suppressClick.current = true;
                          if (textDrag.startMs !== text.startMs) onMoveText(text, textDrag.startMs);
                        }
                      }}
                      onPointerCancel={() => setTextDrag(null)}
                      onClick={() => {
                        if (suppressClick.current) {
                          suppressClick.current = false;
                          return;
                        }
                        onSelectText(text.textId);
                      }}
                      onKeyDown={(event) => {
                        if (disabled || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
                        event.preventDefault();
                        const step = (event.shiftKey ? KEY_STEP_LARGE_MS : KEY_STEP_MS) * (event.key === "ArrowLeft" ? -1 : 1);
                        onSelectText(text.textId);
                        onMoveText(text, Math.max(0, text.startMs + step));
                      }}
                    >
                      {text.text}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {rows.map((track) => (
            <div
              key={track}
              role="group"
              aria-label={trackName(track)}
              data-testid="timeline-track"
              data-track={track}
              className={cn("flex border-b border-line last:border-b-0", isAudioTrack(track) && "bg-surface-raised/40", track === rows.find(isAudioTrack) && "border-t-2 border-t-line-strong")}
              style={{ height: TRACK_HEIGHT }}
            >
              <button
                type="button"
                aria-label={`Réglages de ${trackName(track)}${timeline.tracks[track]?.muted ? ", son coupé" : ""}${timeline.tracks[track]?.hidden ? ", masquée" : ""}`}
                aria-pressed={selectedTrack === track}
                data-testid="track-label"
                className={cn(
                  "sticky left-0 z-10 flex shrink-0 flex-col items-center justify-center border-r border-line bg-surface text-xs font-medium text-fg-muted hover:text-fg",
                  selectedTrack === track && "text-accent",
                )}
                style={{ width: LABEL_WIDTH }}
                onClick={() => onSelectTrack(track)}
              >
                {trackLabel(track)}
                {(timeline.tracks[track]?.muted || timeline.tracks[track]?.hidden) && (
                  <span className="text-[0.625rem] text-warning">{timeline.tracks[track]?.hidden ? "masquée" : "son coupé"}</span>
                )}
              </button>
              <div className="relative flex-1" onClick={(event) => event.target === event.currentTarget && onSelect(null)}>
                {shown.clips
                  .filter((clip) => clip.track === track)
                  .map((clip) => {
                    const span = clipSpan(clip, durations);
                    const left = msToPx(span.start, pxPerSecond);
                    const width = Math.max(4, msToPx(span.end - span.start, pxPerSecond));
                    const selected = clip.clipId === selectedId;
                    const dragging = drag?.clipId === clip.clipId && drag.moved;
                    const name = nameOf(clip.mediaId);
                    const problem = hasProblem(clip.mediaId);
                    const label = `${name}, ${trackName(clip.track)}, à partir de ${formatTimecode(clip.startMs)}, ${span.known ? describeDuration(span.end - span.start) : "durée inconnue"}${clip.muted ? ", son coupé" : ""}${problem ? ", illisible dans ce navigateur" : ""}`;
                    return (
                      <div key={clip.clipId} className={cn("absolute top-1 bottom-1", selected ? "z-10" : "z-0")} style={{ left, width }}>
                        <button
                          type="button"
                          id={clipElementId(clip.clipId)}
                          aria-label={label}
                          aria-pressed={selected}
                          aria-describedby="timeline-help"
                          aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown S Delete"
                          data-testid="timeline-clip"
                          data-clip-id={clip.clipId}
                          className={cn(
                            "flex h-full w-full flex-col justify-center overflow-hidden rounded-md border px-2 text-left text-xs select-none",
                            isAudioTrack(clip.track) || kindOf(clip) === "audio" ? "border-info/40 bg-info/15 text-fg hover:border-info" : "border-accent/40 bg-accent/15 text-fg hover:border-accent",
                            selected && "border-accent bg-accent/30 ring-2 ring-accent",
                            !span.known && "border-r-2 border-dashed",
                            problem && "border-warning/70 bg-warning/15",
                            dragging && "opacity-80 shadow-lg",
                            selected && !disabled ? "cursor-grab touch-none" : "touch-pan-x touch-pan-y",
                          )}
                          onPointerDown={(event) => startDrag(event, clip, "move")}
                          onPointerMove={moveDrag}
                          onPointerUp={(event) => endDrag(event)}
                          onPointerCancel={(event) => endDrag(event, true)}
                          onClick={() => {
                            if (suppressClick.current) {
                              suppressClick.current = false;
                              return;
                            }
                            onSelect(clip.clipId);
                          }}
                          onKeyDown={(event) => onClipKey(event, clip)}
                        >
                          <span className="truncate font-medium">{name}</span>
                          <span className="truncate text-fg-muted tabular-nums">{span.known ? formatTimecode(span.end - span.start) : "Durée inconnue"}</span>
                        </button>
                        {selected && !disabled && (
                          <>
                            <TrimHandle
                              id={`${clipElementId(clip.clipId)}-start`}
                              side="start"
                              label={`Couper le début de ${name}`}
                              onPointerDown={(event) => startDrag(event, clip, "start")}
                              onPointerMove={moveDrag}
                              onPointerUp={(event) => endDrag(event)}
                              onPointerCancel={(event) => endDrag(event, true)}
                              onKeyDown={(event) => onHandleKey(event, clip, "start")}
                            />
                            {span.known && (
                              <TrimHandle
                                id={`${clipElementId(clip.clipId)}-end`}
                                side="end"
                                label={`Couper la fin de ${name}`}
                                onPointerDown={(event) => startDrag(event, clip, "end")}
                                onPointerMove={moveDrag}
                                onPointerUp={(event) => endDrag(event)}
                                onPointerCancel={(event) => endDrag(event, true)}
                                onKeyDown={(event) => onHandleKey(event, clip, "end")}
                              />
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          ))}

          <div
            aria-hidden
            data-testid="playhead"
            className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-accent"
            style={{ left: LABEL_WIDTH + playheadX - 1 }}
          >
            <span className="absolute -top-0 -left-[5px] h-3 w-3 rotate-45 bg-accent" />
          </div>
        </div>
      </div>
    </div>
  );
}

function TrimHandle({
  id,
  side,
  label,
  ...handlers
}: {
  id: string;
  side: "start" | "end";
  label: string;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      id={id}
      aria-label={label}
      aria-keyshortcuts="ArrowLeft ArrowRight"
      data-testid={`trim-${side}`}
      // A 44 px hit area centred on the edge; the visible grip is narrower.
      className={cn("group absolute top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 cursor-ew-resize touch-none items-center justify-center", side === "start" ? "-left-[22px]" : "-right-[22px]")}
      {...handlers}
    >
      <span className="h-9 w-2.5 rounded-sm border border-accent-contrast/40 bg-accent shadow group-hover:w-3 group-focus-visible:w-3" />
    </button>
  );
}

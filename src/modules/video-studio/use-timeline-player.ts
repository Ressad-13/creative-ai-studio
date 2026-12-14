"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { TimelineEngine } from "./engine";
import type { MediaSources } from "./media-sources";
import { displayEnd, playbackAt, type MediaDurations, type TimelineClip, type TimelineState } from "./model/timeline";

/**
 * Plays the timeline in the browser on a canvas (engine.ts): every video
 * track, the text layers, transitions, grading and keyframes are composed at
 * each frame, and the sound of every clip is played at its volume. The clock
 * waits while a clip on screen buffers. Paused, the canvas follows the
 * playhead (scrubbing, edits).
 */
export interface TimelinePlayer {
  playheadMs: number;
  playing: boolean;
  /** The top clip shown at the playhead (null in a gap). */
  shownClip: TimelineClip | null;
  buffering: boolean;
  play(): void;
  pause(): void;
  toggle(): void;
  seek(ms: number): void;
}

export function useTimelinePlayer({
  canvas,
  host,
  timeline,
  durations,
  sources,
  problemFor,
}: {
  /** Hidden element holding the media elements. */
  host?: HTMLElement | null;
  /** The preview canvas (from a callback ref: the engine starts once it is mounted). */
  canvas: HTMLCanvasElement | null;
  timeline: TimelineState;
  durations: MediaDurations;
  sources: MediaSources;
  problemFor: (mediaId: string) => boolean;
}): TimelinePlayer {
  const [playheadMs, setPlayheadMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const engineRef = useRef<TimelineEngine | null>(null);
  const live = useRef({ timeline, durations, problemFor, playhead: 0, playing: false, last: 0 });

  useEffect(() => {
    live.current.timeline = timeline;
    live.current.durations = durations;
    live.current.problemFor = problemFor;
    engineRef.current?.setTimeline(timeline, durations);
  }, [timeline, durations, problemFor]);

  useEffect(() => {
    if (!canvas) return;
    const engine = new TimelineEngine({
      canvas,
      host,
      urlFor: (id) => sources.urlFor(id),
      problemFor: (id) => live.current.problemFor(id),
      onDuration: (id, seconds) => sources.reportDuration(id, seconds),
      onError: (id, element) => sources.reportError(id, element),
    });
    engine.setTimeline(live.current.timeline, live.current.durations);
    engineRef.current = engine;
    let frame = 0;
    const step = (now: number) => {
      const state = live.current;
      if (state.playing) {
        const dt = Math.min(100, now - state.last);
        state.last = now;
        const end = displayEnd(state.timeline, state.durations);
        const { waiting } = engine.render(state.playhead, true);
        setBuffering(waiting);
        if (!waiting) {
          const next = state.playhead + dt;
          if (next >= end) {
            state.playhead = end;
            state.playing = false;
            engine.pauseAll();
            engine.dirty = true;
            setPlaying(false);
            setBuffering(false);
          } else state.playhead = next;
          setPlayheadMs(state.playhead);
        }
      } else if (engine.dirty) {
        engine.render(state.playhead, false);
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      engine.dispose();
      engineRef.current = null;
    };
  }, [canvas, host, sources]);

  const seek = useCallback((ms: number) => {
    const value = Math.max(0, Math.round(ms));
    live.current.playhead = value;
    if (engineRef.current) engineRef.current.dirty = true;
    setPlayheadMs(value);
  }, []);

  const play = useCallback(() => {
    const state = live.current;
    const end = displayEnd(state.timeline, state.durations);
    if (end <= 0) return;
    if (state.playhead >= end) state.playhead = 0;
    setPlayheadMs(state.playhead);
    state.playing = true;
    state.last = performance.now();
    // Started inside the user's gesture (needed by iOS Safari for sound).
    engineRef.current?.render(state.playhead, true);
    setPlaying(true);
  }, []);

  const pause = useCallback(() => {
    live.current.playing = false;
    engineRef.current?.pauseAll();
    if (engineRef.current) engineRef.current.dirty = true;
    setPlaying(false);
    setBuffering(false);
  }, []);

  const toggle = useCallback(() => (live.current.playing ? pause() : play()), [play, pause]);

  // Edits redraw the paused frame.
  useEffect(() => {
    if (engineRef.current) engineRef.current.dirty = true;
  }, [timeline, durations, playheadMs]);

  const shownClip = playbackAt(timeline, playheadMs, durations).clip;
  return { playheadMs, playing, shownClip, buffering, play, pause, toggle, seek };
}

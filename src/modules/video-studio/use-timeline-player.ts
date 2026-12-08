"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { MediaSources } from "./media-sources";
import { clipSpan, displayEnd, playbackAt, previewVolume, type MediaDurations, type TimelineClip, type TimelineState } from "./model/timeline";

/**
 * Plays the timeline in the browser with one <video> element: at each point
 * the clip shown (playbackAt) is loaded through its signed URL and kept in
 * sync with the playhead; gaps advance on the clock with a black frame.
 * While playing, the playhead follows the video's own clock (it waits while
 * the video buffers); at a clip's end the next clip is loaded. No effect, no
 * export: an honest preview of the cut. A clip the browser cannot play is
 * skipped like a gap (the editor shows why).
 */
export interface TimelinePlayer {
  playheadMs: number;
  playing: boolean;
  /** The clip shown at the playhead (null in a gap). */
  shownClip: TimelineClip | null;
  buffering: boolean;
  play(): void;
  pause(): void;
  toggle(): void;
  seek(ms: number): void;
}

const DRIFT_S = 0.3;

export function useTimelinePlayer({
  videoRef,
  timeline,
  durations,
  sources,
  problemFor,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  timeline: TimelineState;
  durations: MediaDurations;
  sources: MediaSources;
  /** True when the media cannot be played here (skipped like a gap). */
  problemFor: (mediaId: string) => boolean;
}): TimelinePlayer {
  const [playheadMs, setPlayheadMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const live = useRef({ timeline, durations, problemFor, playhead: 0, playing: false, loadedKey: "", src: "", pendingSeek: null as number | null });

  useEffect(() => {
    live.current.timeline = timeline;
    live.current.durations = durations;
    live.current.problemFor = problemFor;
  }, [timeline, durations, problemFor]);

  /** Loads and positions the video for `clip` at `sourceMs` (seeks when forced or drifting). */
  const sync = useCallback(
    async (clip: TimelineClip | null, sourceMs: number | null, force: boolean) => {
      const video = videoRef.current;
      if (!video) return;
      if (!clip || sourceMs === null || live.current.problemFor(clip.mediaId)) {
        if (!video.paused) video.pause();
        return;
      }
      const url = await sources.urlFor(clip.mediaId);
      if (!url) return;
      const state = live.current;
      if (state.src !== url) {
        state.src = url;
        state.loadedKey = "";
        video.src = url;
      }
      video.volume = previewVolume(clip);
      video.muted = clip.muted;
      const target = sourceMs / 1000;
      if (force || state.loadedKey !== clip.clipId || Math.abs(video.currentTime - target) > DRIFT_S) {
        state.loadedKey = clip.clipId;
        if (video.readyState >= 1) video.currentTime = target;
        else state.pendingSeek = target;
      }
    },
    [videoRef, sources],
  );

  // Pending seek once the metadata is known; lengths reported to the sources.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onMetadata = () => {
      const pending = live.current.pendingSeek;
      if (pending !== null) {
        live.current.pendingSeek = null;
        video.currentTime = pending;
      }
    };
    video.addEventListener("loadedmetadata", onMetadata);
    return () => video.removeEventListener("loadedmetadata", onMetadata);
  }, [videoRef]);

  // Paused: the video follows the playhead (scrubbing, edits).
  useEffect(() => {
    if (playing) return;
    const point = playbackAt(timeline, playheadMs, durations);
    void sync(point.clip, point.sourceMs, false);
  }, [playing, playheadMs, timeline, durations, sync]);

  // Playing: one frame loop.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const element = videoRef.current;
    const step = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      const state = live.current;
      const video = videoRef.current;
      const end = displayEnd(state.timeline, state.durations);
      const point = playbackAt(state.timeline, state.playhead, state.durations);
      let next = state.playhead;
      let waiting = false;
      if (point.clip && video && !state.problemFor(point.clip.mediaId)) {
        const span = clipSpan(point.clip, state.durations);
        void sync(point.clip, point.sourceMs, false);
        const ready = state.loadedKey === point.clip.clipId && !video.seeking && (video.readyState >= 3 || video.ended);
        if (ready) {
          if (video.paused && !video.ended) void video.play().catch(() => undefined);
          const fromVideo = point.clip.startMs + (video.currentTime * 1000 - point.clip.inMs);
          next = video.ended ? span.end : Math.min(span.end, Math.max(state.playhead, fromVideo));
          if (span.end - next < 20) next = span.end;
        } else {
          waiting = true;
        }
      } else {
        if (video && !video.paused) video.pause();
        next = state.playhead + dt;
        if (point.nextBoundaryMs !== null) next = Math.min(next, point.nextBoundaryMs);
      }
      setBuffering(waiting);
      if (next >= end) {
        state.playhead = end;
        state.playing = false;
        setPlayheadMs(end);
        setPlaying(false);
        video?.pause();
        return;
      }
      state.playhead = next;
      setPlayheadMs(next);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      element?.pause();
      setBuffering(false);
    };
  }, [playing, sync, videoRef]);

  const seek = useCallback((ms: number) => {
    const value = Math.max(0, Math.round(ms));
    live.current.playhead = value;
    setPlayheadMs(value);
  }, []);

  const play = useCallback(() => {
    const state = live.current;
    const end = displayEnd(state.timeline, state.durations);
    if (end <= 0) return;
    if (state.playhead >= end) {
      state.playhead = 0;
      setPlayheadMs(0);
    }
    const point = playbackAt(state.timeline, state.playhead, state.durations);
    void sync(point.clip, point.sourceMs, true);
    // Started from the user's gesture (needed by iOS Safari for sound).
    if (point.clip && videoRef.current && !state.problemFor(point.clip.mediaId)) void videoRef.current.play().catch(() => undefined);
    state.playing = true;
    setPlaying(true);
  }, [sync, videoRef]);

  const pause = useCallback(() => {
    live.current.playing = false;
    setPlaying(false);
  }, []);

  const toggle = useCallback(() => (live.current.playing ? pause() : play()), [play, pause]);

  const shownClip = playbackAt(timeline, playheadMs, durations).clip;
  return { playheadMs, playing, shownClip, buffering, play, pause, toggle, seek };
}

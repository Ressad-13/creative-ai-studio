"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Select } from "@/components/ui/select";
import { Slider } from "@/modules/photo-studio/tools/slider";
import {
  assembleTrack,
  clipEndMs,
  clipLengthMs,
  joinableNext,
  joinClips,
  MAX_TRACK_NAME_LENGTH,
  MIX_GAIN_DB_RANGE,
  moveClip,
  moveTrack,
  removeClip,
  removeTrack,
  sortTracks,
  splitClip,
  updateClip,
  updateTrack,
  type AudioMix,
} from "../../model/mix";
import { formatTime } from "../../model/operations";
import { AudioIcon } from "../audio-icons";
import { formatGain } from "../edit-panels";
import { EffectsPanel } from "./effects-panel";

export type MixSelection = { kind: "track"; id: string } | { kind: "clip"; id: string } | null;

interface InspectorProps {
  mix: AudioMix;
  selection: MixSelection;
  onSelect: (selection: MixSelection) => void;
  playheadMs: number;
  disabled: boolean;
  previewMix: (mix: AudioMix) => void;
  commitMix: (mix: AudioMix) => void;
  newId: () => string;
  /** Usable length of a media (null while it loads). */
  lengthOf: (mediaId: string) => number | null;
}

export function formatPan(value: number): string {
  if (Math.abs(value) < 0.005) return "Centre";
  return `${Math.round(Math.abs(value) * 100)} % ${value < 0 ? "L" : "R"}`;
}

export function MixInspector(props: InspectorProps) {
  const { mix, selection } = props;
  const track = selection?.kind === "track" ? mix.tracks.find((item) => item.id === selection.id) : undefined;
  const clip = selection?.kind === "clip" ? mix.clips.find((item) => item.id === selection.id) : undefined;
  return (
    <section aria-labelledby="mix-inspector-title" className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4">
      <h2 id="mix-inspector-title" className="text-sm font-semibold text-fg">
        {track ? "Track" : clip ? "Clip" : "Inspector"}
      </h2>
      {track ? (
        <TrackInspector {...props} trackId={track.id} key={track.id} />
      ) : clip ? (
        <ClipInspector {...props} clipId={clip.id} />
      ) : (
        <p className="text-sm text-fg-muted">Select a track name or a clip to edit it.</p>
      )}
    </section>
  );
}

function TrackInspector({ mix, trackId, disabled, previewMix, commitMix, onSelect }: InspectorProps & { trackId: string }) {
  const ordered = sortTracks(mix.tracks);
  const index = ordered.findIndex((item) => item.id === trackId);
  const track = ordered[index];
  const [name, setName] = useState(track.name ?? "");
  const saveName = () => {
    if ((track.name ?? "") !== name.trim()) commitMix(updateTrack(mix, track.id, { name: name.trim() || null }));
  };
  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-sm text-fg">
        Track name
        <input
          value={name}
          maxLength={MAX_TRACK_NAME_LENGTH}
          disabled={disabled}
          onChange={(event) => setName(event.target.value)}
          onBlur={saveName}
          onKeyDown={(event) => event.key === "Enter" && saveName()}
          placeholder={`Track ${index + 1}`}
          className="min-h-11 rounded-md border border-line bg-surface-raised px-3 text-fg"
        />
      </label>
      <Slider
        label="Volume"
        value={track.gainDb}
        min={MIX_GAIN_DB_RANGE.min}
        max={MIX_GAIN_DB_RANGE.max}
        step={0.1}
        disabled={disabled}
        format={formatGain}
        onInput={(value) => previewMix(updateTrack(mix, track.id, { gainDb: value }))}
        onCommit={() => commitMix(mix)}
      />
      <Slider
        label="Pan"
        value={track.pan}
        min={-1}
        max={1}
        step={0.01}
        disabled={disabled}
        format={formatPan}
        onInput={(value) => previewMix(updateTrack(mix, track.id, { pan: value }))}
        onCommit={() => commitMix(mix)}
      />
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" className="h-11" disabled={disabled || index === 0} onClick={() => commitMix(moveTrack(mix, track.id, -1))}>
          <Icon name="chevronUp" size={16} />
          Move up
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="h-11"
          disabled={disabled || index === ordered.length - 1}
          onClick={() => commitMix(moveTrack(mix, track.id, 1))}
        >
          <Icon name="chevronDown" size={16} />
          Move down
        </Button>
        <Button variant="secondary" size="sm" className="h-11" disabled={disabled} onClick={() => commitMix(assembleTrack(mix, track.id))}>
          <AudioIcon name="assemble" size={16} />
          Assemble clips
        </Button>
        <Button
          variant="dangerOutline"
          size="sm"
          className="h-11"
          disabled={disabled}
          onClick={() => {
            commitMix(removeTrack(mix, track.id));
            onSelect(null);
          }}
        >
          <Icon name="trash" size={16} />
          Remove track
        </Button>
      </div>
      <EffectsPanel
        key={track.id}
        trackName={track.name ?? `Track ${index + 1}`}
        effects={track.effects}
        disabled={disabled}
        preview={(effects) => previewMix(updateTrack(mix, track.id, { effects }))}
        commit={(effects) => commitMix(effects ? updateTrack(mix, track.id, { effects }) : mix)}
      />
    </div>
  );
}

function ClipInspector({ mix, clipId, playheadMs, disabled, previewMix, commitMix, onSelect, newId, lengthOf }: InspectorProps & { clipId: string }) {
  const clip = mix.clips.find((item) => item.id === clipId)!;
  const length = clipLengthMs(clip);
  const mediaLength = lengthOf(clip.mediaId);
  const canSplit = playheadMs > clip.startMs && playheadMs < clipEndMs(clip);
  const nudge = (deltaMs: number) => commitMix(moveClip(mix, clip.id, clip.startMs + deltaMs));
  const fadeMax = Math.max(10, length);
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <dt className="text-xs text-fg-muted">Start</dt>
          <dd className="font-mono tabular-nums text-fg" data-testid="clip-start">
            {formatTime(clip.startMs, 2)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-fg-muted">End</dt>
          <dd className="font-mono tabular-nums text-fg">{formatTime(clipEndMs(clip), 2)}</dd>
        </div>
        <div>
          <dt className="text-xs text-fg-muted">Length</dt>
          <dd className="font-mono tabular-nums text-fg" data-testid="clip-length">
            {formatTime(length, 2)}
          </dd>
        </div>
      </dl>
      <div role="group" aria-label="Move the clip" className="grid grid-cols-4 gap-1">
        {[
          [-1000, "−1 s"],
          [-NUDGE, "−0.1 s"],
          [NUDGE, "+0.1 s"],
          [1000, "+1 s"],
        ].map(([delta, label]) => (
          <Button
            key={label}
            variant="secondary"
            size="sm"
            className="h-11 px-1"
            disabled={disabled}
            aria-label={`Move the clip ${label}`}
            onClick={() => nudge(Number(delta))}
          >
            {label}
          </Button>
        ))}
      </div>
      <label className="flex flex-col gap-1 text-sm text-fg">
        Track
        <Select value={clip.trackId} disabled={disabled} onChange={(event) => commitMix(moveClip(mix, clip.id, clip.startMs, event.target.value))}>
          {sortTracks(mix.tracks).map((track, index) => (
            <option key={track.id} value={track.id}>
              {track.name ?? `Track ${index + 1}`}
            </option>
          ))}
        </Select>
      </label>
      {mediaLength !== null && (
        <>
          <Slider
            label="Clip start in the recording"
            value={clip.inMs}
            min={0}
            max={Math.max(0, clip.outMs - 10)}
            step={10}
            disabled={disabled}
            format={(value) => formatTime(value, 2)}
            onInput={(value) =>
              previewMix(
                updateClip(mix, clip.id, {
                  inMs: Math.round(value),
                  startMs: Math.max(0, clip.startMs + Math.round(value) - clip.inMs),
                }),
              )
            }
            onCommit={() => commitMix(mix)}
          />
          <Slider
            label="Clip end in the recording"
            value={Math.min(clip.outMs, mediaLength)}
            min={clip.inMs + 10}
            max={Math.max(clip.inMs + 10, mediaLength)}
            step={10}
            disabled={disabled}
            format={(value) => formatTime(value, 2)}
            onInput={(value) => previewMix(updateClip(mix, clip.id, { outMs: Math.round(value) }))}
            onCommit={() => commitMix(mix)}
          />
        </>
      )}
      <Slider
        label="Clip gain"
        value={clip.gainDb}
        min={MIX_GAIN_DB_RANGE.min}
        max={MIX_GAIN_DB_RANGE.max}
        step={0.1}
        disabled={disabled}
        format={formatGain}
        onInput={(value) => previewMix(updateClip(mix, clip.id, { gainDb: value }))}
        onCommit={() => commitMix(mix)}
      />
      <Slider
        label="Clip fade in"
        value={Math.min(clip.fadeInMs, fadeMax)}
        min={0}
        max={fadeMax}
        step={10}
        disabled={disabled}
        format={(value) => formatTime(value, 2)}
        onInput={(value) => previewMix(updateClip(mix, clip.id, { fadeInMs: Math.round(value) }))}
        onCommit={() => commitMix(mix)}
      />
      <Slider
        label="Clip fade out"
        value={Math.min(clip.fadeOutMs, fadeMax)}
        min={0}
        max={fadeMax}
        step={10}
        disabled={disabled}
        format={(value) => formatTime(value, 2)}
        onInput={(value) => previewMix(updateClip(mix, clip.id, { fadeOutMs: Math.round(value) }))}
        onCommit={() => commitMix(mix)}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          className="h-11"
          disabled={disabled || !canSplit}
          title={canSplit ? undefined : "Put the playhead inside the clip"}
          onClick={() => {
            const next = splitClip(mix, clip.id, playheadMs, newId());
            if (next) commitMix(next);
          }}
        >
          <AudioIcon name="scissors" size={16} />
          Split at playhead
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="h-11"
          disabled={disabled || !joinableNext(mix, clip.id)}
          onClick={() => {
            const next = joinClips(mix, clip.id);
            if (next) commitMix(next);
          }}
        >
          <AudioIcon name="join" size={16} />
          Join with next
        </Button>
        <Button
          variant="dangerOutline"
          size="sm"
          className="h-11"
          disabled={disabled}
          onClick={() => {
            commitMix(removeClip(mix, clip.id));
            onSelect(null);
          }}
        >
          <Icon name="trash" size={16} />
          Delete clip
        </Button>
      </div>
    </div>
  );
}

const NUDGE = 100;

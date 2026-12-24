"use client";

import Link from "next/link";
import { useState, type ChangeEvent, type ReactNode } from "react";
import { ColorScopes } from "@/components/color/color-scopes";
import { BUILT_IN_LOOKS, LutFormatError, lutFromFunction, lutToBase64, parseCubeLut } from "@/lib/color/grading";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Select, Textarea } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  GRADE_FIELDS,
  KEYFRAME_PROPERTIES,
  KEYFRAME_RANGES,
  isNeutralGrade,
  keyframeValue,
  removeKeyframe,
  setKeyframe,
  type Grade,
  type Keyframe,
  type KeyframeProperty,
} from "../model/effects";
import {
  describeDuration,
  formatTimecode,
  GAIN_DB_MAX,
  GAIN_DB_MIN,
  isAudioTrack,
  LOOK_MAX_SIZE,
  MAX_TEXT_LENGTH,
  MAX_TRANSITION_MS,
  trackName,
  type TextLayer,
  type TextStyle,
  type TimelineClip,
  type TrackSettings,
} from "../model/timeline";

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-fg">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-fg-subtle">{hint}</p>}
    </div>
  );
}

const formatDb = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(1)} dB`;

// --- Clip: transitions, colour, animation ----------------------------------

const GRADE_LABELS: Record<keyof Grade, string> = { brightness: "Brightness", contrast: "Contrast", saturation: "Saturation", temperature: "Temperature" };
const PROPERTY_LABELS: Record<KeyframeProperty, string> = { opacity: "Opacity", scale: "Scale", x: "Position X", y: "Position Y" };

export function ClipFxPanel({
  clip,
  picture,
  localMs,
  playheadInside,
  disabled,
  onTransition,
  onEffects,
  onLook,
  onKeyframes,
}: {
  clip: TimelineClip;
  /** False for clips on audio tracks (sound only). */
  picture: boolean;
  /** Playhead time from the clip's start. */
  localMs: number;
  playheadInside: boolean;
  disabled: boolean;
  onTransition: (edge: "in" | "out", kind: "none" | "fade" | "crossfade", durationMs: number) => void;
  onEffects: (grade: Partial<Grade>) => void;
  onLook: (look: { lut?: { name: string; size: number; data: string } | null; intensity?: number }) => void;
  onKeyframes: (property: KeyframeProperty, keyframes: Keyframe[]) => void;
}) {
  return (
    <div className="flex flex-col gap-4" data-testid="clip-fx">
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-semibold text-fg">Transitions</legend>
        {(["in", "out"] as const).map((edge) => {
          const transition = edge === "in" ? clip.transitionIn : clip.transitionOut;
          const kind = transition?.kind ?? "none";
          const duration = transition?.durationMs ?? 500;
          return (
            <div key={edge} className="grid grid-cols-[1fr_auto] items-end gap-2">
              <Field id={`transition-${edge}-${clip.clipId}`} label={edge === "in" ? "At the start" : "At the end"}>
                <Select
                  id={`transition-${edge}-${clip.clipId}`}
                  value={kind}
                  disabled={disabled}
                  data-testid={`transition-${edge}`}
                  onChange={(event) => onTransition(edge, event.currentTarget.value as "none" | "fade" | "crossfade", duration)}
                >
                  <option value="none">None</option>
                  <option value="fade">{picture ? "Fade from / to black" : "Fade"}</option>
                  {picture && <option value="crossfade">Crossfade (dissolve)</option>}
                </Select>
              </Field>
              <Field id={`transition-${edge}-ms-${clip.clipId}`} label="Seconds">
                <Select
                  id={`transition-${edge}-ms-${clip.clipId}`}
                  value={String(duration)}
                  disabled={disabled || kind === "none"}
                  onChange={(event) => onTransition(edge, kind, Number(event.currentTarget.value))}
                >
                  {[250, 500, 1000, 1500, 2000, 3000, 5000, MAX_TRANSITION_MS].map((ms) => (
                    <option key={ms} value={ms}>
                      {(ms / 1000).toFixed(ms < 1000 ? 2 : 1)}
                    </option>
                  ))}
                  {![250, 500, 1000, 1500, 2000, 3000, 5000, MAX_TRANSITION_MS].includes(duration) && <option value={duration}>{(duration / 1000).toFixed(2)}</option>}
                </Select>
              </Field>
            </div>
          );
        })}
        {picture && (
          <p className="text-xs text-fg-subtle">
            A crossfade dissolves the clip over what lies under it: overlap it with the previous clip (same track, or the track below) by the length of the
            transition.
          </p>
        )}
      </fieldset>

      {picture && (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-semibold text-fg">Colour</legend>
          {GRADE_FIELDS.map((field) => (
            <Slider
              key={field}
              label={GRADE_LABELS[field]}
              min={-100}
              max={100}
              step={1}
              value={clip.effects[field]}
              disabled={disabled}
              format={(value) => (value > 0 ? `+${value}` : String(value))}
              data-testid={`grade-${field}`}
              onValueChange={(value) => onEffects({ [field]: value })}
            />
          ))}
          <Button variant="ghost" size="sm" className="self-start" disabled={disabled || isNeutralGrade(clip.effects)} onClick={() => onEffects({ brightness: 0, contrast: 0, saturation: 0, temperature: 0 })}>
            Reset colour
          </Button>
        </fieldset>
      )}

      {picture && <ClipLookControls clip={clip} disabled={disabled} onLook={onLook} />}

      {picture && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-semibold text-fg">Animation (keyframes)</legend>
          <p className="text-xs text-fg-subtle">
            Set a value at the playhead to add a keyframe there; values are interpolated between keyframes.
            {!playheadInside && " Move the playhead inside the clip to add keyframes."}
          </p>
          {KEYFRAME_PROPERTIES.map((property) => (
            <KeyframeRow
              key={property}
              property={property}
              keyframes={clip.keyframes[property]}
              localMs={localMs}
              disabled={disabled || !playheadInside}
              onChange={(keyframes) => onKeyframes(property, keyframes)}
            />
          ))}
        </fieldset>
      )}
    </div>
  );
}

/** The clip's look: a built-in LUT or a .cube file, its intensity, or none. */
function ClipLookControls({ clip, disabled, onLook }: { clip: TimelineClip; disabled: boolean; onLook: (look: { lut?: { name: string; size: number; data: string } | null; intensity?: number }) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const look = clip.look;

  const importCube = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError(null);
    if (file.size > 20 * 1024 * 1024) {
      setError("This file is larger than 20 MB; a .cube LUT is usually a few MB at most.");
      return;
    }
    setReading(true);
    try {
      const { title, lut } = parseCubeLut(await file.text(), LOOK_MAX_SIZE);
      const name = (title ?? file.name.replace(/\.cube$/i, "")).slice(0, 80).trim() || "Imported LUT";
      onLook({ lut: { name, size: lut.size, data: lutToBase64(lut) } });
    } catch (failure) {
      setError(failure instanceof LutFormatError ? failure.message : "This file could not be read as a .cube LUT.");
    } finally {
      setReading(false);
    }
  };

  return (
    <fieldset className="flex flex-col gap-2" data-testid="clip-look">
      <legend className="mb-1 text-sm font-semibold text-fg">Look (LUT)</legend>
      <p className="text-xs text-fg-muted" data-testid="clip-look-current">
        {look.data ? `Applied: ${look.name ?? "LUT"}` : "No LUT on this clip."}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {BUILT_IN_LOOKS.map((entry) => (
          <Button
            key={entry.id}
            variant="secondary"
            size="sm"
            className="h-11"
            disabled={disabled}
            aria-pressed={look.name === entry.name}
            onClick={() => {
              setError(null);
              const lut = lutFromFunction(LOOK_MAX_SIZE, entry.transform);
              onLook({ lut: { name: entry.name, size: lut.size, data: lutToBase64(lut) } });
            }}
          >
            {entry.name}
          </Button>
        ))}
      </div>
      <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-dashed border-line-strong px-3 text-sm text-fg hover:bg-surface-hover has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
        {reading ? "Reading the LUT…" : "Import a .cube file for this clip"}
        <input type="file" accept=".cube,text/plain" className="sr-only" disabled={disabled || reading} onChange={(event) => void importCube(event)} />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {look.data && (
        <>
          <Slider label="Look intensity" min={0} max={100} step={1} value={look.intensity} disabled={disabled} format={(value) => `${value} %`} onValueChange={(value) => onLook({ intensity: value })} />
          <Button variant="ghost" size="sm" className="h-11 self-start" disabled={disabled} onClick={() => onLook({ lut: null })}>
            Remove the look
          </Button>
        </>
      )}
      <ColorScopes source={() => document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]')} watch={clip} />
    </fieldset>
  );
}

function KeyframeRow({
  property,
  keyframes,
  localMs,
  disabled,
  onChange,
}: {
  property: KeyframeProperty;
  keyframes: readonly Keyframe[];
  localMs: number;
  disabled: boolean;
  onChange: (keyframes: Keyframe[]) => void;
}) {
  const range = KEYFRAME_RANGES[property];
  const at = Math.max(0, Math.round(localMs));
  const value = keyframeValue(keyframes, at) ?? range.neutral;
  const onKey = keyframes.some((k) => k.atMs === at);
  const format = (v: number) => (property === "opacity" ? `${Math.round(v * 100)} %` : property === "scale" ? `${v.toFixed(2)}×` : `${Math.round(v * 100)} %`);
  return (
    <div className="flex flex-col gap-1 rounded-md border border-line p-2" data-testid={`keyframes-${property}`}>
      <Slider
        label={`${PROPERTY_LABELS[property]}${keyframes.length ? ` · ${keyframes.length} keyframe${keyframes.length === 1 ? "" : "s"}` : ""}`}
        min={range.min}
        max={range.max}
        step={range.step}
        value={value}
        disabled={disabled}
        format={format}
        onValueChange={(next) => onChange(setKeyframe(keyframes, at, Math.min(range.max, Math.max(range.min, next))))}
      />
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" disabled={disabled || onKey} onClick={() => onChange(setKeyframe(keyframes, at, value))}>
          <Icon name="plus" size={16} />
          Keyframe here
        </Button>
        <Button variant="ghost" size="sm" disabled={disabled || !onKey} onClick={() => onChange(removeKeyframe(keyframes, at))}>
          Remove this one
        </Button>
        <Button variant="ghost" size="sm" disabled={keyframes.length === 0} onClick={() => onChange([])}>
          Clear
        </Button>
      </div>
    </div>
  );
}

// --- Text layer --------------------------------------------------------------

export function TextInspector({
  text,
  playheadMs,
  disabled,
  onUpdate,
  onRemove,
}: {
  text: TextLayer;
  playheadMs: number;
  disabled: boolean;
  onUpdate: (changes: Partial<TextStyle> & { startMs?: number; durationMs?: number; text?: string }) => void;
  onRemove: () => void;
}) {
  const [draft, setDraft] = useState<{ id: string; value: string } | null>(null);
  const value = draft?.id === text.textId ? draft.value : text.text;
  const commit = () => {
    if (draft && draft.id === text.textId && draft.value.trim() && draft.value !== text.text) onUpdate({ text: draft.value.slice(0, MAX_TEXT_LENGTH) });
    setDraft(null);
  };
  const id = `text-${text.textId}`;
  return (
    <div className="flex flex-col gap-3" data-testid="text-inspector">
      <p className="text-xs text-fg-muted tabular-nums">
        {text.kind === "subtitle" ? "Subtitle" : "Title"} · {formatTimecode(text.startMs)} – {formatTimecode(text.startMs + text.durationMs)} ({describeDuration(text.durationMs)})
      </p>
      <Field id={id} label="Text" hint="Saved when you leave the field.">
        <Textarea
          id={id}
          value={value}
          maxLength={MAX_TEXT_LENGTH}
          disabled={disabled}
          aria-invalid={!value.trim() || undefined}
          onChange={(event) => setDraft({ id: text.textId, value: event.currentTarget.value })}
          onBlur={commit}
        />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={disabled} onClick={() => onUpdate({ startMs: Math.round(playheadMs) })}>
          Start at playhead
        </Button>
        <Button variant="secondary" disabled={disabled || playheadMs <= text.startMs} onClick={() => onUpdate({ durationMs: Math.max(1, Math.round(playheadMs - text.startMs)) })}>
          End at playhead
        </Button>
      </div>
      <Slider label="Duration" min={0.5} max={30} step={0.1} value={Math.min(30, text.durationMs / 1000)} disabled={disabled} format={(v) => `${v.toFixed(1)} s`} onValueChange={(v) => onUpdate({ durationMs: Math.round(v * 1000) })} />
      <Slider label="Horizontal position" min={0} max={1} step={0.01} value={text.x} disabled={disabled} format={(v) => `${Math.round(v * 100)} %`} onValueChange={(x) => onUpdate({ x })} />
      <Slider label="Vertical position" min={0} max={1} step={0.01} value={text.y} disabled={disabled} format={(v) => `${Math.round(v * 100)} %`} onValueChange={(y) => onUpdate({ y })} />
      <Slider label="Size" min={12} max={200} step={1} value={text.size} disabled={disabled} format={(v) => `${v} px`} onValueChange={(size) => onUpdate({ size })} />
      <div className="grid grid-cols-2 gap-2">
        <Field id={`${id}-color`} label="Colour">
          <input
            id={`${id}-color`}
            type="color"
            value={text.color.slice(0, 7)}
            disabled={disabled}
            className="h-11 w-full cursor-pointer rounded-md border border-line bg-surface-raised"
            onChange={(event) => onUpdate({ color: event.currentTarget.value.toUpperCase() })}
          />
        </Field>
        <Field id={`${id}-align`} label="Alignment">
          <Select id={`${id}-align`} value={text.align} disabled={disabled} onChange={(event) => onUpdate({ align: event.currentTarget.value as TextStyle["align"] })}>
            <option value="left">Left</option>
            <option value="center">Centre</option>
            <option value="right">Right</option>
          </Select>
        </Field>
      </div>
      <Switch label="Box behind the text" checked={text.background !== null} disabled={disabled} onCheckedChange={(on) => onUpdate({ background: on ? "#000000A6" : null })} />
      <Switch label="Bold" checked={text.bold} disabled={disabled} onCheckedChange={(bold) => onUpdate({ bold })} />
      <Switch label="Italic" checked={text.italic} disabled={disabled} onCheckedChange={(italic) => onUpdate({ italic })} />
      <Button variant="dangerOutline" disabled={disabled} aria-keyshortcuts="Delete" onClick={onRemove}>
        <Icon name="trash" size={18} />
        Remove text
      </Button>
    </div>
  );
}

// --- Track -------------------------------------------------------------------

export function TrackInspector({
  track,
  clipCount,
  disabled,
  onChange,
}: {
  track: TrackSettings;
  clipCount: number;
  disabled: boolean;
  onChange: (changes: { gainDb?: number; muted?: boolean; hidden?: boolean }) => void;
}) {
  return (
    <div className="flex flex-col gap-3" data-testid="track-inspector">
      <p className="text-sm text-fg-muted">
        {trackName(track.track).replace(/^./, (c) => c.toUpperCase())} · {clipCount} clip{clipCount === 1 ? "" : "s"}
      </p>
      <Slider
        label="Track volume"
        min={GAIN_DB_MIN}
        max={GAIN_DB_MAX}
        step={0.5}
        value={track.gainDb}
        disabled={disabled}
        format={formatDb}
        data-testid="track-gain"
        onValueChange={(gainDb) => onChange({ gainDb })}
      />
      <Switch label="Mute the track" checked={track.muted} disabled={disabled} onCheckedChange={(muted) => onChange({ muted })} />
      {!isAudioTrack(track.track) && <Switch label="Hide the picture" checked={track.hidden} disabled={disabled} onCheckedChange={(hidden) => onChange({ hidden })} />}
      <p className="text-xs text-fg-subtle">
        {isAudioTrack(track.track)
          ? "Audio tracks play sound files, and the sound of videos placed on them."
          : "Video track 1 is on top of the picture. The preview plays volumes above 0 dB at the original level; the export applies them."}
      </p>
    </div>
  );
}

// --- AI tools ------------------------------------------------------------------

/** Honest status of the AI editing tools: what runs on the device, and what is not available. */
export function AiToolsNote() {
  return (
    <Alert tone="info" title="AI tools for video">
      Automatic subtitles run on this device with a free open model: make them in the{" "}
      <Link href="/model-manager" className="font-medium underline">
        AI Model Manager
      </Link>
      , then import the SRT here (Subtitles). Automatic cuts, scene detection and smart reframing are not available, and nothing is simulated.
    </Alert>
  );
}

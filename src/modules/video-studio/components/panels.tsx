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

const GRADE_LABELS: Record<keyof Grade, string> = { brightness: "Luminosité", contrast: "Contraste", saturation: "Saturation", temperature: "Température" };
const PROPERTY_LABELS: Record<KeyframeProperty, string> = { opacity: "Opacité", scale: "Échelle", x: "Position X", y: "Position Y" };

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
              <Field id={`transition-${edge}-${clip.clipId}`} label={edge === "in" ? "Au début" : "À la fin"}>
                <Select
                  id={`transition-${edge}-${clip.clipId}`}
                  value={kind}
                  disabled={disabled}
                  data-testid={`transition-${edge}`}
                  onChange={(event) => onTransition(edge, event.currentTarget.value as "none" | "fade" | "crossfade", duration)}
                >
                  <option value="none">Aucun</option>
                  <option value="fade">{picture ? "Fondu depuis / vers le noir" : "Fondu"}</option>
                  {picture && <option value="crossfade">Fondu enchaîné</option>}
                </Select>
              </Field>
              <Field id={`transition-${edge}-ms-${clip.clipId}`} label="Secondes">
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
            Un fondu enchaîné fait apparaître le clip sur ce qu&apos;il y a dessous : fais-le chevaucher le clip précédent (même piste, ou piste du dessous) de la durée de la transition.
          </p>
        )}
      </fieldset>

      {picture && (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-semibold text-fg">Couleur</legend>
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
            Réinitialiser la couleur
          </Button>
        </fieldset>
      )}

      {picture && <ClipLookControls clip={clip} disabled={disabled} onLook={onLook} />}

      {picture && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-semibold text-fg">Animation (images clés)</legend>
          <p className="text-xs text-fg-subtle">
            Règle une valeur à la tête de lecture pour y ajouter une image clé ; les valeurs sont interpolées entre les images clés.
            {!playheadInside && " Place la tête de lecture dans le clip pour ajouter des images clés."}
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
      setError("Ce fichier dépasse 20 Mo ; une LUT .cube fait d'habitude quelques Mo au plus.");
      return;
    }
    setReading(true);
    try {
      const { title, lut } = parseCubeLut(await file.text(), LOOK_MAX_SIZE);
      const name = (title ?? file.name.replace(/\.cube$/i, "")).slice(0, 80).trim() || "LUT importée";
      onLook({ lut: { name, size: lut.size, data: lutToBase64(lut) } });
    } catch (failure) {
      setError(failure instanceof LutFormatError ? failure.message : "Ce fichier n'a pas pu être lu comme une LUT .cube.");
    } finally {
      setReading(false);
    }
  };

  return (
    <fieldset className="flex flex-col gap-2" data-testid="clip-look">
      <legend className="mb-1 text-sm font-semibold text-fg">Look (LUT)</legend>
      <p className="text-xs text-fg-muted" data-testid="clip-look-current">
        {look.data ? `Appliquée : ${look.name ?? "LUT"}` : "Aucune LUT sur ce clip."}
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
        {reading ? "Lecture de la LUT…" : "Importer un fichier .cube pour ce clip"}
        <input type="file" accept=".cube,text/plain" className="sr-only" disabled={disabled || reading} onChange={(event) => void importCube(event)} />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {look.data && (
        <>
          <Slider label="Intensité du look" min={0} max={100} step={1} value={look.intensity} disabled={disabled} format={(value) => `${value} %`} onValueChange={(value) => onLook({ intensity: value })} />
          <Button variant="ghost" size="sm" className="h-11 self-start" disabled={disabled} onClick={() => onLook({ lut: null })}>
            Retirer le look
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
        label={`${PROPERTY_LABELS[property]}${keyframes.length ? ` · ${keyframes.length} image${keyframes.length === 1 ? "" : "s"} clé${keyframes.length === 1 ? "" : "s"}` : ""}`}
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
          Image clé ici
        </Button>
        <Button variant="ghost" size="sm" disabled={disabled || !onKey} onClick={() => onChange(removeKeyframe(keyframes, at))}>
          Retirer celle-ci
        </Button>
        <Button variant="ghost" size="sm" disabled={keyframes.length === 0} onClick={() => onChange([])}>
          Effacer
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
        {text.kind === "subtitle" ? "Sous-titre" : "Titre"} · {formatTimecode(text.startMs)} – {formatTimecode(text.startMs + text.durationMs)} ({describeDuration(text.durationMs)})
      </p>
      <Field id={id} label="Texte" hint="Enregistré quand tu quittes le champ.">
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
          Début à la tête de lecture
        </Button>
        <Button variant="secondary" disabled={disabled || playheadMs <= text.startMs} onClick={() => onUpdate({ durationMs: Math.max(1, Math.round(playheadMs - text.startMs)) })}>
          Fin à la tête de lecture
        </Button>
      </div>
      <Slider label="Durée" min={0.5} max={30} step={0.1} value={Math.min(30, text.durationMs / 1000)} disabled={disabled} format={(v) => `${v.toFixed(1)} s`} onValueChange={(v) => onUpdate({ durationMs: Math.round(v * 1000) })} />
      <Slider label="Position horizontale" min={0} max={1} step={0.01} value={text.x} disabled={disabled} format={(v) => `${Math.round(v * 100)} %`} onValueChange={(x) => onUpdate({ x })} />
      <Slider label="Position verticale" min={0} max={1} step={0.01} value={text.y} disabled={disabled} format={(v) => `${Math.round(v * 100)} %`} onValueChange={(y) => onUpdate({ y })} />
      <Slider label="Taille" min={12} max={200} step={1} value={text.size} disabled={disabled} format={(v) => `${v} px`} onValueChange={(size) => onUpdate({ size })} />
      <div className="grid grid-cols-2 gap-2">
        <Field id={`${id}-color`} label="Couleur">
          <input
            id={`${id}-color`}
            type="color"
            value={text.color.slice(0, 7)}
            disabled={disabled}
            className="h-11 w-full cursor-pointer rounded-md border border-line bg-surface-raised"
            onChange={(event) => onUpdate({ color: event.currentTarget.value.toUpperCase() })}
          />
        </Field>
        <Field id={`${id}-align`} label="Alignement">
          <Select id={`${id}-align`} value={text.align} disabled={disabled} onChange={(event) => onUpdate({ align: event.currentTarget.value as TextStyle["align"] })}>
            <option value="left">Gauche</option>
            <option value="center">Centre</option>
            <option value="right">Droite</option>
          </Select>
        </Field>
      </div>
      <Switch label="Fond derrière le texte" checked={text.background !== null} disabled={disabled} onCheckedChange={(on) => onUpdate({ background: on ? "#000000A6" : null })} />
      <Switch label="Gras" checked={text.bold} disabled={disabled} onCheckedChange={(bold) => onUpdate({ bold })} />
      <Switch label="Italique" checked={text.italic} disabled={disabled} onCheckedChange={(italic) => onUpdate({ italic })} />
      <Button variant="dangerOutline" disabled={disabled} aria-keyshortcuts="Delete" onClick={onRemove}>
        <Icon name="trash" size={18} />
        Retirer le texte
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
        label="Volume de la piste"
        min={GAIN_DB_MIN}
        max={GAIN_DB_MAX}
        step={0.5}
        value={track.gainDb}
        disabled={disabled}
        format={formatDb}
        data-testid="track-gain"
        onValueChange={(gainDb) => onChange({ gainDb })}
      />
      <Switch label="Couper le son de la piste" checked={track.muted} disabled={disabled} onCheckedChange={(muted) => onChange({ muted })} />
      {!isAudioTrack(track.track) && <Switch label="Masquer l'image" checked={track.hidden} disabled={disabled} onCheckedChange={(hidden) => onChange({ hidden })} />}
      <p className="text-xs text-fg-subtle">
        {isAudioTrack(track.track)
          ? "Les pistes audio lisent les sons, et le son des vidéos posées dessus."
          : "La piste vidéo 1 est au-dessus de l'image. L'aperçu lit les volumes au-dessus de 0 dB au niveau d'origine ; l'export les applique."}
      </p>
    </div>
  );
}

// --- AI tools ------------------------------------------------------------------

/** Honest status of the AI editing tools: what runs on the device, and what is not available. */
export function AiToolsNote() {
  return (
    <Alert tone="info" title="Outils IA pour la vidéo">
      Les sous-titres automatiques se font sur cet appareil avec un modèle ouvert gratuit : crée-les dans{" "}
      <Link href="/model-manager" className="font-medium underline">
        Outils sur l&apos;appareil
      </Link>
      , puis importe le SRT ici (Sous-titres). Les coupes automatiques, la détection de scènes et le recadrage intelligent ne sont pas disponibles, et rien n&apos;est simulé.
    </Alert>
  );
}

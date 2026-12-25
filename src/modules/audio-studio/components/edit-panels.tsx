"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Slider } from "@/modules/photo-studio/tools/slider";
import { formatTime } from "../model/operations";
import { playbackPlan } from "../model/playback";
import { GAIN_DB_RANGE, MAX_FADE_MS, MAX_LABEL_LENGTH, MAX_REGIONS, normalizeLabel, sortRegions, trimmedRange, type AudioEditState, type AudioRegion } from "../model/state";
import { AudioIcon } from "./audio-icons";
import { MIN_LENGTH_MS, type Selection } from "./waveform-view";

export interface PanelProps {
  state: AudioEditState;
  durationMs: number;
  disabled: boolean;
  /** Local preview while a control moves. */
  preview: (state: AudioEditState) => void;
  /** Commit `state`, or the current preview when omitted. */
  commit: (state?: AudioEditState) => void;
}

export function formatGain(value: number): string {
  const text = value.toFixed(1);
  return `${value > 0 ? "+" : ""}${text} dB`;
}

/** Gain and fades. */
export function LevelsPanel({ state, durationMs, disabled, preview, commit }: PanelProps) {
  const { startMs, endMs } = trimmedRange(state, durationMs);
  const fadeMax = Math.max(10, Math.min(MAX_FADE_MS, endMs - startMs));
  const plan = playbackPlan(state, durationMs);
  const shortened = Math.round(plan.fadeInMs) < state.fade.inMs || Math.round(plan.fadeOutMs) < state.fade.outMs;
  return (
    <div className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <legend className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">Gain</legend>
          <Button variant="ghost" size="sm" className="h-11" disabled={disabled || state.gainDb === 0} onClick={() => commit({ ...state, gainDb: 0 })}>
            Réinitialiser le gain
          </Button>
        </div>
        <Slider
          label="Gain"
          value={state.gainDb}
          min={GAIN_DB_RANGE.min}
          max={GAIN_DB_RANGE.max}
          step={0.1}
          disabled={disabled}
          format={formatGain}
          onInput={(value) => preview({ ...state, gainDb: value })}
          onCommit={() => commit()}
        />
        {state.gainDb > 0 && <p className="text-xs text-fg-subtle">Les crêtes au-dessus du maximum sont en orange : elles vont saturer.</p>}
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <legend className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">Fondus</legend>
          <Button
            variant="ghost"
            size="sm"
            className="h-11"
            disabled={disabled || (state.fade.inMs === 0 && state.fade.outMs === 0)}
            onClick={() => commit({ ...state, fade: { inMs: 0, outMs: 0 } })}
          >
            Réinitialiser les fondus
          </Button>
        </div>
        <Slider
          label="Fondu d'entrée"
          value={Math.min(state.fade.inMs, fadeMax)}
          min={0}
          max={fadeMax}
          step={10}
          disabled={disabled}
          format={(value) => formatTime(value, 2)}
          onInput={(value) => preview({ ...state, fade: { ...state.fade, inMs: Math.round(value) } })}
          onCommit={() => commit()}
        />
        <Slider
          label="Fondu de sortie"
          value={Math.min(state.fade.outMs, fadeMax)}
          min={0}
          max={fadeMax}
          step={10}
          disabled={disabled}
          format={(value) => formatTime(value, 2)}
          onInput={(value) => preview({ ...state, fade: { ...state.fade, outMs: Math.round(value) } })}
          onCommit={() => commit()}
        />
        {shortened && <p className="text-xs text-fg-subtle">Les fondus sont plus longs que l&apos;enregistrement coupé : l&apos;aperçu les raccourcit en proportion.</p>}
      </fieldset>
    </div>
  );
}

/** Trim points (dragged on the waveform), reset and trim to the selection. */
export function TrimPanel({ state, durationMs, disabled, commit, selection }: PanelProps & { selection: Selection | null }) {
  const { startMs, endMs } = trimmedRange(state, durationMs);
  const trimmed = state.trim.inMs !== 0 || state.trim.outMs !== null;
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <dt className="text-xs text-fg-muted">Début</dt>
          <dd className="font-mono tabular-nums text-fg" data-testid="trim-start">
            {formatTime(startMs)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-fg-muted">End</dt>
          <dd className="font-mono tabular-nums text-fg" data-testid="trim-end">
            {formatTime(endMs)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-fg-muted">Durée</dt>
          <dd className="font-mono tabular-nums text-fg">{formatTime(endMs - startMs)}</dd>
        </div>
      </dl>
      <p className="text-xs text-fg-subtle">Fais glisser les poignées blanches sur la forme d&apos;onde, ou sélectionnes-en une et utilise les flèches.</p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          disabled={disabled || !selection || selection.endMs - selection.startMs < MIN_LENGTH_MS}
          onClick={() => selection && commit({ ...state, trim: { inMs: selection.startMs, outMs: selection.endMs >= durationMs ? null : selection.endMs } })}
        >
          <AudioIcon name="trim" size={18} />
          Couper à la sélection
        </Button>
        <Button variant="ghost" disabled={disabled || !trimmed} onClick={() => commit({ ...state, trim: { inMs: 0, outMs: null } })}>
          <AudioIcon name="reset" size={18} />
          Réinitialiser la coupe
        </Button>
      </div>
    </div>
  );
}

interface RegionsPanelProps extends PanelProps {
  selection: Selection | null;
  selectedRegionId: string | null;
  onSelectRegion: (id: string | null) => void;
  onSelectionChange: (selection: Selection | null) => void;
  newId: () => string;
}

/** Regions: create from the selection, rename, select (to move or resize on the waveform), remove. */
export function RegionsPanel({ state, disabled, commit, selection, selectedRegionId, onSelectRegion, onSelectionChange, newId }: RegionsPanelProps) {
  const regions = sortRegions(state.regions);
  const full = regions.length >= MAX_REGIONS;
  const canCreate = !disabled && !full && selection !== null && selection.endMs - selection.startMs >= MIN_LENGTH_MS;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <Button
          variant="secondary"
          className="self-start"
          disabled={!canCreate}
          onClick={() => {
            if (!selection) return;
            const region: AudioRegion = { id: newId(), startMs: selection.startMs, endMs: selection.endMs, label: null };
            commit({ ...state, regions: sortRegions([...state.regions, region]) });
            onSelectionChange(null);
            onSelectRegion(region.id);
          }}
        >
          <AudioIcon name="region" size={18} />
          Ajouter une région depuis la sélection
        </Button>
        <p className="text-xs text-fg-subtle">
          {full
            ? `Un projet contient au maximum ${MAX_REGIONS} régions.`
            : selection
              ? `Selection ${formatTime(selection.startMs, 2)} – ${formatTime(selection.endMs, 2)}.`
              : "Fais glisser sur la forme d'onde pour sélectionner un passage."}
        </p>
      </div>
      {regions.length === 0 ? (
        <p className="text-sm text-fg-muted">Aucune région pour l&apos;instant.</p>
      ) : (
        <ul aria-label="Régions" className="flex flex-col gap-2">
          {regions.map((region, index) => (
            <RegionItem
              key={region.id}
              region={region}
              index={index}
              selected={region.id === selectedRegionId}
              disabled={disabled}
              onSelect={() => onSelectRegion(region.id === selectedRegionId ? null : region.id)}
              onRename={(label) => commit({ ...state, regions: state.regions.map((item) => (item.id === region.id ? { ...item, label } : item)) })}
              onRemove={() => {
                if (region.id === selectedRegionId) onSelectRegion(null);
                commit({ ...state, regions: state.regions.filter((item) => item.id !== region.id) });
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function RegionItem({
  region,
  index,
  selected,
  disabled,
  onSelect,
  onRename,
  onRemove,
}: {
  region: AudioRegion;
  index: number;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
  onRename: (label: string | null) => void;
  onRemove: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? region.label ?? "";
  const name = region.label ?? `Région ${index + 1}`;
  const save = () => {
    if (draft === null) return;
    const label = normalizeLabel(draft);
    setDraft(null);
    if (label !== (region.label ?? null)) onRename(label);
  };
  return (
    <li
      data-testid="region-item"
      aria-current={selected || undefined}
      className="flex flex-col gap-2 rounded-md border border-line bg-surface-raised p-2 aria-[current=true]:border-highlight"
    >
      <div className="flex items-center gap-2">
        <Button variant="ghost" className="min-w-0 flex-1 justify-start px-2" aria-pressed={selected} onClick={onSelect}>
          <AudioIcon name="tag" size={18} className="shrink-0 text-highlight" />
          <span className="truncate">{name}</span>
          <span className="ml-auto font-mono text-xs text-fg-muted tabular-nums">
            {formatTime(region.startMs, 2)} – {formatTime(region.endMs, 2)}
          </span>
        </Button>
        <Button variant="dangerOutline" size="icon" aria-label={`Retirer ${name}`} disabled={disabled} onClick={onRemove}>
          <Icon name="close" size={18} />
        </Button>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <span className="sr-only">Label of {name}</span>
        <input
          type="text"
          value={value}
          maxLength={MAX_LABEL_LENGTH}
          placeholder="Nom (facultatif)"
          disabled={disabled}
          aria-label={`Nom de ${name}`}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              save();
            } else if (event.key === "Escape") {
              setDraft(null);
            }
          }}
          className="h-11 w-full min-w-0 rounded-md border border-line bg-surface px-3 text-base text-fg placeholder:text-fg-subtle focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] sm:text-sm"
        />
      </label>
      {selected && <p className="text-xs text-fg-subtle">Fais glisser la région sur la forme d&apos;onde pour la déplacer, ou ses poignées orange pour la redimensionner.</p>}
    </li>
  );
}

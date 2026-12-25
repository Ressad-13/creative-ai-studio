"use client";

import { Button } from "@/components/ui/button";
import type { PhotoDetailState, PhotoVignetteState } from "@/types/photo";
import { ADJUST_PARAMETERS, DETAIL_PARAMETERS, VIGNETTE_PARAMETERS, type NumberParameter } from "../model/operations";
import { NEUTRAL_ADJUST, NEUTRAL_DETAIL, NEUTRAL_VIGNETTE, type AdjustKey, type PhotoEditState } from "../model/state";
import { Slider } from "./slider";
import type { PhotoTool, PhotoToolProps } from "./types";

export function formatAdjust(key: AdjustKey, value: number): string {
  if (key === "exposure") return `${value > 0 ? "+" : ""}${value.toFixed(2)} EV`;
  return formatSigned(value);
}

function formatSigned(value: number): string {
  const rounded = Math.round(value);
  return `${rounded > 0 ? "+" : ""}${rounded}`;
}

/** A group of sliders over one part of the state (adjust, detail or vignette). */
interface Group {
  title: string;
  /** Visible name of the reset button. */
  resetLabel: string;
  keys: string[];
  spec: (key: string) => NumberParameter;
  get: (state: PhotoEditState, key: string) => number;
  set: (state: PhotoEditState, values: Record<string, number>) => PhotoEditState;
  format: (key: string, value: number) => string;
}

const adjustGroup = (title: string, keys: AdjustKey[]): Group => ({
  title,
  resetLabel: `Réinitialiser ${title.toLowerCase()}`,
  keys,
  spec: (key) => ADJUST_PARAMETERS[key as AdjustKey],
  get: (state, key) => state.adjust[key as AdjustKey],
  set: (state, values) => ({ ...state, adjust: { ...state.adjust, ...values } }),
  format: (key, value) => formatAdjust(key as AdjustKey, value),
});

const groups: Group[] = [
  adjustGroup("Lumière", ["exposure", "contrast", "highlights", "shadows", "whites", "blacks"]),
  adjustGroup("Couleur", ["temperature", "tint", "vibrance", "saturation"]),
  {
    title: "Détail",
    resetLabel: "Réinitialiser le détail",
    keys: ["sharpness", "clarity"],
    spec: (key) => DETAIL_PARAMETERS[key as keyof PhotoDetailState],
    get: (state, key) => state.detail[key as keyof PhotoDetailState],
    set: (state, values) => ({ ...state, detail: { ...state.detail, ...values } }),
    format: (key, value) => (key === "clarity" ? formatSigned(value) : String(Math.round(value))),
  },
  {
    title: "Vignette",
    resetLabel: "Réinitialiser la vignette",
    keys: ["amount", "midpoint", "feather", "roundness"],
    spec: (key) => VIGNETTE_PARAMETERS[key as keyof PhotoVignetteState],
    get: (state, key) => state.vignette[key as keyof PhotoVignetteState],
    set: (state, values) => ({ ...state, vignette: { ...state.vignette, ...values } }),
    format: (key, value) => (key === "amount" ? formatSigned(value) : String(Math.round(value))),
  },
];

const neutralOf = (group: Group, key: string): number =>
  group.title === "Détail"
    ? NEUTRAL_DETAIL[key as keyof PhotoDetailState]
    : group.title === "Vignette"
      ? NEUTRAL_VIGNETTE[key as keyof PhotoVignetteState]
      : NEUTRAL_ADJUST[key as AdjustKey];

function AdjustPanel({ state, disabled, preview, commit }: PhotoToolProps) {
  return (
    <div className="flex flex-col gap-6">
      {groups.map((group) => {
        const neutral = group.keys.every((key) => group.get(state, key) === neutralOf(group, key));
        return (
          <fieldset key={group.title} className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <legend className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">{group.title}</legend>
              <Button
                variant="ghost"
                size="sm"
                className="h-11"
                disabled={disabled || neutral}
                onClick={() => commit(group.set(state, Object.fromEntries(group.keys.map((key) => [key, neutralOf(group, key)]))))}
              >
                {group.resetLabel}
              </Button>
            </div>
            {group.keys.map((key) => {
              const spec = group.spec(key);
              return (
                <Slider
                  key={key}
                  label={group.title === "Vignette" ? `Vignette ${spec.label.toLowerCase()}` : spec.label}
                  value={group.get(state, key)}
                  min={spec.min}
                  max={spec.max}
                  step={spec.step}
                  defaultValue={spec.defaultValue}
                  disabled={disabled}
                  format={(value) => group.format(key, value)}
                  onInput={(value) => preview(group.set(state, { [key]: value }))}
                  onCommit={() => commit()}
                />
              );
            })}
          </fieldset>
        );
      })}
    </div>
  );
}

export const adjustTool: PhotoTool = { id: "adjust", label: "Réglages", icon: "sliders", viewer: "result", Panel: AdjustPanel };

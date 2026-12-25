"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { HSL_FIELD_LABELS, HSL_RANGE_LABELS } from "../model/operations";
import { HSL_FIELDS, HSL_RANGES, isNeutralHsl, neutralHsl, type HslField, type HslRangeName, type PhotoEditState } from "../model/state";
import { Slider } from "./slider";
import type { PhotoTool, PhotoToolProps } from "./types";

/** Swatch colour of each hue range. */
const SWATCHES: Record<HslRangeName, string> = {
  red: "hsl(0 75% 52%)",
  orange: "hsl(30 85% 52%)",
  yellow: "hsl(55 85% 52%)",
  green: "hsl(120 55% 42%)",
  aqua: "hsl(180 60% 42%)",
  blue: "hsl(225 70% 55%)",
  purple: "hsl(270 55% 55%)",
  magenta: "hsl(310 60% 52%)",
};

function MixerPanel({ state, disabled, preview, commit }: PhotoToolProps) {
  const [range, setRange] = useState<HslRangeName>("red");
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const withField = (field: HslField, value: number): PhotoEditState => ({
    ...state,
    hsl: { ...state.hsl, [range]: { ...state.hsl[range], [field]: value } },
  });
  const edited = (name: HslRangeName) => HSL_FIELDS.some((field) => state.hsl[name][field] !== 0);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = HSL_RANGES.indexOf(range);
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (index + step + HSL_RANGES.length) % HSL_RANGES.length;
    setRange(HSL_RANGES[next]);
    refs.current[next]?.focus();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">Mélangeur de couleurs</h3>
        <Button variant="ghost" size="sm" className="h-11" disabled={disabled || isNeutralHsl(state.hsl)} onClick={() => commit({ ...state, hsl: neutralHsl() })}>
          Réinitialiser le mélangeur
        </Button>
      </div>
      <div role="radiogroup" aria-label="Plage de couleur" className="grid grid-cols-4 gap-1" onKeyDown={onKeyDown}>
        {HSL_RANGES.map((name, index) => (
          <button
            key={name}
            ref={(element) => {
              refs.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-checked={name === range}
            tabIndex={name === range ? 0 : -1}
            onClick={() => setRange(name)}
            className={cn(
              "relative flex min-h-11 flex-col items-center justify-center gap-1 rounded-md border border-transparent px-1 text-xs text-fg-muted hover:text-fg",
              "aria-checked:border-line-strong aria-checked:bg-surface-raised aria-checked:text-fg",
            )}
          >
            <span aria-hidden className="h-4 w-4 rounded-full ring-1 ring-line-strong" style={{ background: SWATCHES[name] }} />
            {HSL_RANGE_LABELS[name]}
            {edited(name) && <span aria-label="modifié" className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-accent" />}
          </button>
        ))}
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">{HSL_RANGE_LABELS[range]}</legend>
        {HSL_FIELDS.map((field) => (
          <Slider
            key={`${range}-${field}`}
            label={`${HSL_RANGE_LABELS[range]} ${HSL_FIELD_LABELS[field].toLowerCase()}`}
            value={state.hsl[range][field]}
            min={-100}
            max={100}
            step={1}
            disabled={disabled}
            format={(value) => `${Math.round(value) > 0 ? "+" : ""}${Math.round(value)}`}
            onInput={(value) => preview(withField(field, value))}
            onCommit={() => commit()}
          />
        ))}
      </fieldset>
    </div>
  );
}

export const mixerTool: PhotoTool = { id: "mixer", label: "Mélangeur", icon: "mixer", viewer: "result", Panel: MixerPanel };

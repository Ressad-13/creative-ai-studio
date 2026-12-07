"use client";

import { Button } from "@/components/ui/button";
import { ADJUST_PARAMETERS } from "../model/operations";
import { NEUTRAL_ADJUST, type AdjustKey } from "../model/state";
import { Slider } from "./slider";
import type { PhotoTool, PhotoToolProps } from "./types";

const groups: { title: string; keys: AdjustKey[] }[] = [
  { title: "Light", keys: ["exposure", "contrast", "highlights", "shadows", "whites", "blacks"] },
  { title: "Color", keys: ["temperature", "tint", "vibrance", "saturation"] },
];

export function formatAdjust(key: AdjustKey, value: number): string {
  if (key === "exposure") return `${value > 0 ? "+" : ""}${value.toFixed(2)} EV`;
  const rounded = Math.round(value);
  return `${rounded > 0 ? "+" : ""}${rounded}`;
}

function AdjustPanel({ state, disabled, preview, commit }: PhotoToolProps) {
  return (
    <div className="flex flex-col gap-6">
      {groups.map((group) => {
        const neutral = group.keys.every((key) => state.adjust[key] === 0);
        return (
          <fieldset key={group.title} className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <legend className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">{group.title}</legend>
              <Button
                variant="ghost"
                size="sm"
                className="h-11"
                disabled={disabled || neutral}
                onClick={() => {
                  const reset = Object.fromEntries(group.keys.map((key) => [key, NEUTRAL_ADJUST[key]]));
                  commit({ ...state, adjust: { ...state.adjust, ...reset } });
                }}
              >
                Reset {group.title.toLowerCase()}
              </Button>
            </div>
            {group.keys.map((key) => {
              const spec = ADJUST_PARAMETERS[key];
              return (
                <Slider
                  key={key}
                  label={spec.label}
                  value={state.adjust[key]}
                  min={spec.min}
                  max={spec.max}
                  step={spec.step}
                  disabled={disabled}
                  format={(value) => formatAdjust(key, value)}
                  onInput={(value) => preview({ ...state, adjust: { ...state.adjust, [key]: value } })}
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

export const adjustTool: PhotoTool = { id: "adjust", label: "Adjust", icon: "sliders", viewer: "result", Panel: AdjustPanel };

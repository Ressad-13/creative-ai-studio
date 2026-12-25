"use client";

import { Button } from "@/components/ui/button";
import { PhotoIcon } from "../components/photo-icons";
import { ANGLE_RANGE } from "../model/operations";
import { normalizeQuarterTurns } from "../model/geometry";
import { Slider } from "./slider";
import type { PhotoTool, PhotoToolProps } from "./types";

function TransformPanel({ state, disabled, preview, commit }: PhotoToolProps) {
  const turn = (delta: number) =>
    commit({ ...state, rotation: { ...state.rotation, quarter_turns: normalizeQuarterTurns(state.rotation.quarter_turns + delta) } });
  const neutral =
    state.rotation.quarter_turns === 0 && state.rotation.angle === 0 && !state.flip.horizontal && !state.flip.vertical;
  return (
    <div className="flex flex-col gap-6">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">Rotation</legend>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" disabled={disabled} onClick={() => turn(-1)}>
            <PhotoIcon name="rotateLeft" />
            Pivoter à gauche
          </Button>
          <Button variant="secondary" disabled={disabled} onClick={() => turn(1)}>
            <PhotoIcon name="rotate" />
            Pivoter à droite
          </Button>
        </div>
        <Slider
          label="Redresser"
          value={state.rotation.angle}
          min={ANGLE_RANGE.min}
          max={ANGLE_RANGE.max}
          step={0.1}
          disabled={disabled}
          format={(value) => `${value > 0 ? "+" : ""}${value.toFixed(1)}°`}
          onInput={(angle) => preview({ ...state, rotation: { ...state.rotation, angle } })}
          onCommit={() => commit()}
        />
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">Miroir</legend>
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="secondary"
            aria-pressed={state.flip.horizontal}
            disabled={disabled}
            className="aria-pressed:border-accent aria-pressed:text-accent"
            onClick={() => commit({ ...state, flip: { ...state.flip, horizontal: !state.flip.horizontal } })}
          >
            <PhotoIcon name="flipHorizontal" />
            Miroir horizontal
          </Button>
          <Button
            variant="secondary"
            aria-pressed={state.flip.vertical}
            disabled={disabled}
            className="aria-pressed:border-accent aria-pressed:text-accent"
            onClick={() => commit({ ...state, flip: { ...state.flip, vertical: !state.flip.vertical } })}
          >
            <PhotoIcon name="flipVertical" />
            Miroir vertical
          </Button>
        </div>
      </fieldset>
      <Button
        variant="ghost"
        disabled={disabled || neutral}
        onClick={() => commit({ ...state, rotation: { quarter_turns: 0, angle: 0 }, flip: { horizontal: false, vertical: false } })}
      >
        <PhotoIcon name="reset" />
        Réinitialiser la rotation et le miroir
      </Button>
    </div>
  );
}

export const transformTool: PhotoTool = { id: "transform", label: "Rotation", icon: "rotate", viewer: "result", Panel: TransformPanel };

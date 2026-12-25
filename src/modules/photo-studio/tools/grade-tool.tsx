"use client";

import { useRef, useState, type ChangeEvent, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { BUILT_IN_LOOKS, LutFormatError, lutFromFunction, lutToBase64, parseCubeLut } from "@/lib/color/grading";
import { ColorScopes } from "@/components/color/color-scopes";
import { GRADE_WHEEL_LABELS, LUT_MAX_SIZE } from "../model/operations";
import { GRADE_WHEELS, isNeutralGrade, neutralGrade, NO_LUT, type GradeWheelName, type PhotoEditState } from "../model/state";
import { Slider } from "./slider";
import type { PhotoTool, PhotoToolProps } from "./types";

const signed = (value: number) => `${Math.round(value) > 0 ? "+" : ""}${Math.round(value)}`;

/**
 * A colour wheel: dragging sets hue (angle) and amount (distance from the
 * centre). Arrow keys turn the hue (left/right) and change the amount
 * (up/down); the sliders below give the exact values.
 */
function ColorWheel({
  label,
  hue,
  amount,
  disabled,
  onChange,
  onCommit,
}: {
  label: string;
  hue: number;
  amount: number;
  disabled: boolean;
  onChange: (hue: number, amount: number) => void;
  onCommit: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const angle = (hue * Math.PI) / 180;
  const radius = amount / 100;
  // Hue 0 (red) at the top, turning clockwise.
  const puckX = 50 + Math.sin(angle) * radius * 50;
  const puckY = 50 - Math.cos(angle) * radius * 50;

  const update = (event: PointerEvent<HTMLDivElement>) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const dx = (event.clientX - box.left) / box.width - 0.5;
    const dy = (event.clientY - box.top) / box.height - 0.5;
    const nextHue = Math.round(((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360);
    const nextAmount = Math.round(Math.min(1, Math.hypot(dx, dy) * 2) * 100);
    onChange(nextHue, nextAmount);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 2;
    if (event.key === "ArrowLeft") onChange((hue - step + 360) % 360, amount);
    else if (event.key === "ArrowRight") onChange((hue + step) % 360, amount);
    else if (event.key === "ArrowUp") onChange(hue, Math.min(100, amount + step));
    else if (event.key === "ArrowDown") onChange(hue, Math.max(0, amount - step));
    else return;
    event.preventDefault();
  };

  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={`Roue ${label}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(amount)}
      aria-valuetext={`hue ${Math.round(hue)}°, amount ${Math.round(amount)}`}
      aria-disabled={disabled}
      data-testid={`wheel-${label.toLowerCase()}`}
      className="relative aspect-square w-full max-w-32 touch-none rounded-full ring-1 ring-line-strong outline-none focus-visible:ring-2 focus-visible:ring-accent aria-disabled:opacity-50"
      style={{ background: "radial-gradient(circle, hsl(0 0% 50%) 0%, transparent 70%), conic-gradient(from 0deg, hsl(0 80% 55%), hsl(60 80% 55%), hsl(120 80% 45%), hsl(180 80% 45%), hsl(240 80% 60%), hsl(300 80% 55%), hsl(360 80% 55%))" }}
      onPointerDown={(event) => {
        if (disabled) return;
        dragging.current = true;
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Synthetic pointers cannot be captured; the drag still works inside the wheel.
        }
        update(event);
      }}
      onPointerMove={(event) => {
        if (dragging.current) update(event);
      }}
      onPointerUp={() => {
        if (!dragging.current) return;
        dragging.current = false;
        onCommit();
      }}
      onPointerCancel={() => {
        dragging.current = false;
        onCommit();
      }}
      onKeyDown={onKeyDown}
      onKeyUp={(event) => {
        if (event.key.startsWith("Arrow")) onCommit();
      }}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
        style={{ left: `${puckX}%`, top: `${puckY}%`, background: amount > 0 ? `hsl(${hue} 80% 55%)` : "hsl(0 0% 50%)" }}
      />
    </div>
  );
}

function GradePanel({ state, disabled, preview, commit }: PhotoToolProps) {
  const [wheel, setWheel] = useState<GradeWheelName>("midtones");
  const [lutError, setLutError] = useState<string | null>(null);
  const [loadingLut, setLoadingLut] = useState(false);

  const withWheel = (name: GradeWheelName, patch: Partial<PhotoEditState["grade"]["shadows"]>): PhotoEditState => ({
    ...state,
    grade: { ...state.grade, [name]: { ...state.grade[name], ...patch } },
  });
  const withLut = (patch: Partial<PhotoEditState["lut"]>): PhotoEditState => ({ ...state, lut: { ...state.lut, ...patch } });

  const applyLook = (id: string) => {
    const look = BUILT_IN_LOOKS.find((entry) => entry.id === id);
    if (!look) return;
    setLutError(null);
    const lut = lutFromFunction(LUT_MAX_SIZE, look.transform);
    commit(withLut({ name: look.name, size: lut.size, data: lutToBase64(lut), intensity: state.lut.data ? state.lut.intensity : 100 }));
  };

  const importCube = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setLutError(null);
    if (file.size > 20 * 1024 * 1024) {
      setLutError("Ce fichier dépasse 20 Mo ; une LUT .cube fait d'habitude quelques Mo au plus.");
      return;
    }
    setLoadingLut(true);
    try {
      const { title, lut } = parseCubeLut(await file.text(), LUT_MAX_SIZE);
      const name = (title ?? file.name.replace(/\.cube$/i, "")).slice(0, 80).trim() || "LUT importée";
      commit(withLut({ name, size: lut.size, data: lutToBase64(lut), intensity: 100 }));
    } catch (error) {
      setLutError(error instanceof LutFormatError ? error.message : "Ce fichier n'a pas pu être lu comme une LUT .cube.");
    } finally {
      setLoadingLut(false);
    }
  };

  const current = state.grade[wheel];

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="grade-wheels-title" className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 id="grade-wheels-title" className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">
            Roues de couleur
          </h3>
          <Button variant="ghost" size="sm" className="h-11" disabled={disabled || isNeutralGrade(state.grade)} onClick={() => commit({ ...state, grade: neutralGrade() })}>
            Réinitialiser les roues
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {GRADE_WHEELS.map((name) => (
            <div key={name} className="flex flex-col items-center gap-1">
              <ColorWheel
                label={GRADE_WHEEL_LABELS[name]}
                hue={state.grade[name].hue}
                amount={state.grade[name].amount}
                disabled={disabled}
                onChange={(hue, amount) => {
                  setWheel(name);
                  preview(withWheel(name, { hue, amount }));
                }}
                onCommit={() => commit()}
              />
              <button
                type="button"
                aria-pressed={wheel === name}
                onClick={() => setWheel(name)}
                className="min-h-11 rounded-md px-2 text-xs text-fg-muted aria-pressed:bg-surface-raised aria-pressed:text-fg"
              >
                {GRADE_WHEEL_LABELS[name]}
              </button>
            </div>
          ))}
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">{GRADE_WHEEL_LABELS[wheel]}</legend>
          <Slider
            key={`${wheel}-hue`}
            label={`Teinte ${GRADE_WHEEL_LABELS[wheel]}`}
            value={current.hue}
            min={0}
            max={360}
            step={1}
            disabled={disabled}
            format={(value) => `${Math.round(value)}°`}
            onInput={(value) => preview(withWheel(wheel, { hue: value }))}
            onCommit={() => commit()}
          />
          <Slider
            key={`${wheel}-amount`}
            label={`Intensité ${GRADE_WHEEL_LABELS[wheel]}`}
            value={current.amount}
            min={0}
            max={100}
            step={1}
            disabled={disabled}
            format={(value) => String(Math.round(value))}
            onInput={(value) => preview(withWheel(wheel, { amount: value }))}
            onCommit={() => commit()}
          />
          <Slider
            key={`${wheel}-luminance`}
            label={`Luminance ${GRADE_WHEEL_LABELS[wheel]}`}
            value={current.luminance}
            min={-100}
            max={100}
            step={1}
            disabled={disabled}
            format={signed}
            onInput={(value) => preview(withWheel(wheel, { luminance: value }))}
            onCommit={() => commit()}
          />
          <Slider
            label="Balance"
            value={state.grade.balance}
            min={-100}
            max={100}
            step={1}
            disabled={disabled}
            format={signed}
            onInput={(value) => preview({ ...state, grade: { ...state.grade, balance: value } })}
            onCommit={() => commit()}
          />
        </fieldset>
      </section>

      <section aria-labelledby="grade-lut-title" className="flex flex-col gap-3">
        <h3 id="grade-lut-title" className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">
          Look (LUT)
        </h3>
        <p className="text-sm text-fg-muted" data-testid="lut-current">
          {state.lut.data ? `Appliquée : ${state.lut.name ?? "LUT"}` : "Aucune LUT appliquée."}
        </p>
        <div className="grid grid-cols-2 gap-2">
          {BUILT_IN_LOOKS.map((look) => (
            <Button key={look.id} variant="secondary" size="sm" className="h-11" disabled={disabled} aria-pressed={state.lut.name === look.name} onClick={() => applyLook(look.id)}>
              {look.name}
            </Button>
          ))}
        </div>
        <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-dashed border-line-strong px-3 text-sm text-fg hover:bg-surface-hover has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
          {loadingLut ? "Lecture de la LUT…" : "Importer un fichier .cube"}
          <input type="file" accept=".cube,text/plain" className="sr-only" disabled={disabled || loadingLut} onChange={(event) => void importCube(event)} />
        </label>
        {lutError && (
          <p role="alert" className="text-sm text-danger">
            {lutError}
          </p>
        )}
        {state.lut.data && (
          <>
            <Slider
              label="Intensité de la LUT"
              value={state.lut.intensity}
              min={0}
              max={100}
              step={1}
              defaultValue={100}
              disabled={disabled}
              format={(value) => `${Math.round(value)} %`}
              onInput={(value) => preview(withLut({ intensity: value }))}
              onCommit={() => commit()}
            />
            <Button variant="ghost" size="sm" className="h-11 self-start" disabled={disabled} onClick={() => commit(withLut({ ...NO_LUT, intensity: state.lut.intensity }))}>
              Retirer la LUT
            </Button>
          </>
        )}
      </section>

      <ColorScopes source={() => document.querySelector<HTMLCanvasElement>('[data-testid="photo-viewer"] canvas')} watch={state} />
    </div>
  );
}

export const gradeTool: PhotoTool = { id: "grade", label: "Étalonner", icon: "grade", viewer: "result", Panel: GradePanel };

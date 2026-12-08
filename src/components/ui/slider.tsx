"use client";

import { useId, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange" | "size"> {
  label: string;
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Formats the visible value (e.g. "+12", "35 %"). */
  format?: (value: number) => string;
}

/**
 * Labelled range slider on the native input (keyboard: arrows, Page Up/Down,
 * Home/End). The track fills up to the value with the accent; the input is
 * 44 px tall so the thumb is easy to grab on touch screens.
 */
export function Slider({ label, value, onValueChange, min = 0, max = 100, step = 1, format, className, ...props }: SliderProps) {
  const id = useId();
  const percent = max === min ? 0 : ((value - min) / (max - min)) * 100;
  const text = format ? format(value) : String(value);
  return (
    <div className={cn("flex flex-col", className)}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <label htmlFor={id} className="text-fg-muted">
          {label}
        </label>
        <output htmlFor={id} className="font-mono text-xs tabular-nums text-fg">
          {text}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={text}
        onChange={(event) => onValueChange(Number(event.target.value))}
        className="ds-slider h-11 w-full cursor-pointer appearance-none bg-transparent"
        style={{ ["--fill" as string]: `${percent}%` }}
        {...props}
      />
    </div>
  );
}

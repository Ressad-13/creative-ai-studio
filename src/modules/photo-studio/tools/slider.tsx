"use client";

import { useEffect, useId, useRef } from "react";

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  /** Value restored by a double-click (0 by default). */
  defaultValue?: number;
  format: (value: number) => string;
  /** Every movement (local preview). */
  onInput: (value: number) => void;
  /** Release (pointer up, key press done, or a value set programmatically): the edit is committed. */
  onCommit: () => void;
}

/**
 * Native range input (keyboard, screen readers and touch for free) with its
 * value. The native "change" event fires on release, which commits; "input"
 * previews. Double-click resets to the default (0) and commits.
 */
export function Slider({ label, value, min, max, step, disabled, defaultValue = 0, format, onInput, onCommit }: SliderProps) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  const commitRef = useRef(onCommit);
  useEffect(() => {
    commitRef.current = onCommit;
  });
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    const listener = () => commitRef.current();
    input.addEventListener("change", listener);
    return () => input.removeEventListener("change", listener);
  }, []);
  const text = format(value);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-sm">
        <label htmlFor={id} className="text-fg">
          {label}
        </label>
        <output htmlFor={id} className="font-mono text-xs text-fg-muted tabular-nums">
          {text}
        </output>
      </div>
      <input
        ref={ref}
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={text}
        onChange={(event) => onInput(Number(event.target.value))}
        onDoubleClick={() => {
          if (disabled || value === defaultValue) return;
          onInput(defaultValue);
          commitRef.current();
        }}
        className="h-11 w-full cursor-pointer accent-[var(--accent)] disabled:cursor-not-allowed"
      />
    </div>
  );
}

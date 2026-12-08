"use client";

import { useRef, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";
import { Icon, type IconName } from "./icon";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
  /** Show only the icon (the label stays the accessible name). */
  iconOnly?: boolean;
}

interface SegmentedControlProps<T extends string> {
  label: string;
  value: T;
  options: readonly SegmentOption<T>[];
  onValueChange: (value: T) => void;
  size?: "md" | "sm";
  className?: string;
}

/**
 * One choice among a few (radiogroup). Roving focus: Tab reaches the selected
 * option, arrow keys (and Home/End) move and select, as for native radios.
 */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onValueChange,
  size = "md",
  className,
}: SegmentedControlProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, number> = {
      ArrowRight: 1,
      ArrowDown: 1,
      ArrowLeft: -1,
      ArrowUp: -1,
    };
    let next: number | null = null;
    if (event.key in keys) {
      const rtl = event.currentTarget.matches(":dir(rtl)");
      const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
      const step = keys[event.key] * (rtl && horizontal ? -1 : 1);
      next = (selectedIndex + step + options.length) % options.length;
    } else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = options.length - 1;
    if (next === null) return;
    event.preventDefault();
    onValueChange(options[next].value);
    refs.current[next]?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn("inline-flex rounded-md border border-line bg-surface-sunken p-0.5", className)}
    >
      {options.map((option, index) => {
        const selected = index === selectedIndex;
        return (
          <button
            key={option.value}
            ref={(element) => {
              refs.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.iconOnly ? option.label : undefined}
            title={option.iconOnly ? option.label : undefined}
            tabIndex={selected ? 0 : -1}
            onClick={() => onValueChange(option.value)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-[calc(var(--radius-md)-2px)] px-3 text-sm font-medium",
              "transition-[background-color,color,box-shadow] duration-(--duration-fast) ease-standard",
              size === "md" ? "min-h-10 min-w-10" : "min-h-8 min-w-8",
              "pointer-coarse:min-h-11 pointer-coarse:min-w-11",
              selected
                ? "bg-surface-raised text-fg shadow-raised ring-1 ring-line-strong"
                : "text-fg-muted hover:text-fg",
            )}
          >
            {option.icon && <Icon name={option.icon} size={16} />}
            {!option.iconOnly && option.label}
          </button>
        );
      })}
    </div>
  );
}

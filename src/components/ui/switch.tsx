"use client";

import { useId } from "react";
import { cn } from "@/lib/cn";

interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * On/off toggle (role="switch") for settings that apply immediately. The whole
 * row is the 44 px target; Space and Enter toggle it (native button).
 */
export function Switch({ checked, onCheckedChange, label, description, disabled, className }: SwitchProps) {
  const descriptionId = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-describedby={description ? descriptionId : undefined}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "group flex min-h-11 w-full items-center justify-between gap-4 rounded-md px-1 text-left text-sm",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
    >
      <span className="flex flex-col">
        <span className="font-medium text-fg">{label}</span>
        {description && (
          <span id={descriptionId} className="text-xs text-fg-muted">
            {description}
          </span>
        )}
      </span>
      <span
        aria-hidden
        className={cn(
          "relative inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition-colors duration-(--duration-base) ease-standard",
          checked ? "border-accent bg-accent" : "border-line-strong bg-surface-hover",
        )}
      >
        <span
          className={cn(
            "size-4.5 rounded-full shadow-sm transition-transform duration-(--duration-base) ease-emphasized",
            checked ? "translate-x-[18px] bg-accent-contrast" : "translate-x-[3px] bg-fg-muted",
          )}
        />
      </span>
    </button>
  );
}

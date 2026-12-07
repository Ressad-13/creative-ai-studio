"use client";

import type { InputHTMLAttributes, Ref } from "react";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/cn";

export const inputClasses =
  "h-11 w-full min-w-0 rounded-md border border-line bg-surface-raised px-3 text-base text-fg sm:text-sm " +
  "placeholder:text-fg-subtle transition-[border-color,box-shadow] duration-150 ease-out " +
  "hover:border-line-strong focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 " +
  "disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-danger aria-invalid:ring-danger/40";

/**
 * Text input of the design system: 44 px tall, 16 px text on mobile (no
 * zoom on focus in iOS Safari), error state driven by aria-invalid.
 */
export function Input({
  className,
  ref,
  readOnly,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  // Read-only until hydrated: React would erase text typed before it takes over.
  const hydrated = useHydrated();
  return <input ref={ref} className={cn(inputClasses, className)} readOnly={readOnly || !hydrated} {...props} />;
}

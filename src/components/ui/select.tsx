"use client";

import type { Ref, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/cn";
import { Icon } from "./icon";
import { inputClasses } from "./input";

/**
 * Native <select> styled like Input: keeps the platform picker (best on
 * iPhone) and its keyboard behaviour. Use with FormField for the label.
 */
export function Select({
  className,
  ref,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { ref?: Ref<HTMLSelectElement> }) {
  return (
    <div className="relative">
      <select ref={ref} className={cn(inputClasses, "appearance-none pr-10", className)} {...props}>
        {children}
      </select>
      <Icon
        name="chevronDown"
        size={16}
        className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-fg-subtle"
      />
    </div>
  );
}

/** Multi-line text input with the same states as Input. */
export function Textarea({
  className,
  ref,
  readOnly,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  const hydrated = useHydrated();
  return (
    <textarea
      ref={ref}
      className={cn(inputClasses, "h-auto min-h-24 py-2.5 leading-relaxed", className)}
      readOnly={readOnly || !hydrated}
      {...props}
    />
  );
}

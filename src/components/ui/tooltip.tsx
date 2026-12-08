"use client";

import { cloneElement, useEffect, useId, useState, type ReactElement } from "react";
import { cn } from "@/lib/cn";

type TriggerProps = {
  "aria-describedby"?: string;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
};

/**
 * Short supplementary text shown on hover (after a delay) and on keyboard
 * focus, linked with aria-describedby. Escape hides it (WCAG 1.4.13). Never
 * put essential information or interactive content in a tooltip: on touch
 * screens it only appears on focus.
 */
export function Tooltip({
  content,
  side = "top",
  children,
}: {
  content: string;
  side?: "top" | "bottom" | "right";
  children: ReactElement<TriggerProps>;
}) {
  const id = useId();
  // idle → waiting (hover delay) → open. Focus opens at once.
  const [phase, setPhase] = useState<"idle" | "waiting" | "open">("idle");
  const open = phase === "open";

  useEffect(() => {
    if (phase !== "waiting") return;
    const timer = setTimeout(() => setPhase("open"), 400);
    return () => clearTimeout(timer);
  }, [phase]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPhase("idle");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const show = (delayed: boolean) => setPhase((current) => (current === "open" ? current : delayed ? "waiting" : "open"));
  const hide = () => setPhase("idle");

  const trigger = cloneElement(children, {
    "aria-describedby": [children.props["aria-describedby"], id].filter(Boolean).join(" "),
    onPointerEnter: () => {
      children.props.onPointerEnter?.();
      show(true);
    },
    onPointerLeave: () => {
      children.props.onPointerLeave?.();
      hide();
    },
    onFocus: () => {
      children.props.onFocus?.();
      show(false);
    },
    onBlur: () => {
      children.props.onBlur?.();
      hide();
    },
  });

  return (
    <span className="relative inline-flex">
      {trigger}
      <span
        id={id}
        role="tooltip"
        className={cn(
          "pointer-events-none absolute z-50 w-max max-w-64 rounded-md border border-line-strong bg-surface-raised px-2.5 py-1.5 text-xs text-fg shadow-overlay",
          side === "top" && "bottom-full left-1/2 mb-2 -translate-x-1/2",
          side === "bottom" && "top-full left-1/2 mt-2 -translate-x-1/2",
          side === "right" && "top-1/2 left-full ml-2 -translate-y-1/2",
          open ? "animate-pop-in" : "hidden",
        )}
      >
        {content}
      </span>
    </span>
  );
}

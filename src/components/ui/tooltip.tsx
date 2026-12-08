"use client";

import { cloneElement, useEffect, useId, useRef, useState, type ReactElement } from "react";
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
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const show = (delay: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(true), delay);
  };
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    setOpen(false);
  };

  const trigger = cloneElement(children, {
    "aria-describedby": [children.props["aria-describedby"], id].filter(Boolean).join(" "),
    onPointerEnter: () => {
      children.props.onPointerEnter?.();
      show(400);
    },
    onPointerLeave: () => {
      children.props.onPointerLeave?.();
      hide();
    },
    onFocus: () => {
      children.props.onFocus?.();
      show(0);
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

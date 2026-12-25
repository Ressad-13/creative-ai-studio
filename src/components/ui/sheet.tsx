"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Icon } from "./icon";

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  /** "bottom" (mobile tool panels) or "right" (inspector on desktop). Default: bottom on phones, right from sm. */
  side?: "auto" | "bottom" | "right";
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * Modal sheet on the native <dialog> (inert background, focus trap, Escape),
 * like Dialog but anchored to an edge: a bottom sheet on phones, a side panel
 * on larger screens. Focus returns to the opener when it closes.
 */
export function Sheet({ open, onClose, title, description, side = "auto", footer, children, className }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const handleClose = () => {
      const target = opener.current;
      opener.current = null;
      if (target instanceof HTMLElement && target.isConnected) target.focus();
    };
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, []);

  const position = {
    auto: "inset-x-0 bottom-0 top-auto max-h-[85dvh] w-full rounded-t-xl border-t sm:inset-y-0 sm:right-0 sm:left-auto sm:h-dvh sm:max-h-none sm:w-[min(26rem,90vw)] sm:rounded-none sm:border-t-0 sm:border-l",
    bottom: "inset-x-0 bottom-0 top-auto max-h-[85dvh] w-full rounded-t-xl border-t",
    right: "inset-y-0 right-0 left-auto h-dvh max-h-none w-[min(26rem,90vw)] border-l",
  }[side];

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className={cn(
        "fixed m-0 max-w-none border-line bg-surface p-0 text-fg shadow-overlay backdrop:bg-overlay open:animate-sheet-in",
        position,
        className,
      )}
    >
      {open && (
        <div className="flex h-full max-h-[inherit] flex-col">
          {(side === "bottom" || side === "auto") && (
            <span aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line-strong sm:hidden" />
          )}
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-3">
            <div className="flex flex-col gap-0.5 pt-2">
              <h2 id={titleId} className="text-base font-semibold tracking-tight">
                {title}
              </h2>
              {description && (
                <div id={descriptionId} className="text-sm text-fg-muted">
                  {description}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="-mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg"
            >
              <Icon name="close" size={18} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

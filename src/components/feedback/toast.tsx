"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";

export type ToastTone = "info" | "success" | "warning" | "danger";

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
  /** Milliseconds before it disappears; 0 keeps it until dismissed. Default 5000 (danger: 0). */
  duration?: number;
}

interface ToastEntry extends Required<Omit<ToastOptions, "description">> {
  id: number;
  description?: string;
}

interface ToastApi {
  notify: (options: ToastOptions) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const noop: ToastApi = { notify: () => -1, dismiss: () => undefined };

/** Access to notifications. Outside the provider (tests, server) calls are ignored. */
export function useToast(): ToastApi {
  return useContext(ToastContext) ?? noop;
}

const toneIcon: Record<ToastTone, IconName> = { info: "info", success: "check", warning: "alert", danger: "alert" };
const toneColor: Record<ToastTone, string> = {
  info: "text-info",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
};

/**
 * Transient notifications for the result of an action. Two live regions exist
 * from the start (so screen readers announce what is added): polite for
 * information, assertive for errors. Toasts pause while hovered or focused and
 * never carry the only copy of essential information.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((toast) => toast.id !== id)), []);
  const notify = useCallback((options: ToastOptions) => {
    const id = nextId.current++;
    const tone = options.tone ?? "info";
    const entry: ToastEntry = {
      id,
      title: options.title,
      description: options.description,
      tone,
      duration: options.duration ?? (tone === "danger" ? 0 : 5000),
    };
    setToasts((list) => [...list.slice(-3), entry]);
    return id;
  }, []);
  const api = useMemo(() => ({ notify, dismiss }), [notify, dismiss]);

  const region = (assertive: boolean) => (
    <div
      role={assertive ? "alert" : "status"}
      aria-live={assertive ? "assertive" : "polite"}
      aria-label={assertive ? "Notifications d'erreur" : "Notifications"}
      className="flex w-full flex-col items-center gap-2 sm:items-end"
    >
      {toasts
        .filter((toast) => (toast.tone === "danger") === assertive)
        .map((toast) => (
          <ToastItem key={toast.id} toast={toast} onDismiss={() => dismiss(toast.id)} />
        ))}
    </div>
  );

  return (
    <ToastContext value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-4 sm:items-end">
        {region(false)}
        {region(true)}
      </div>
    </ToastContext>
  );
}

function ToastItem({ toast, onDismiss }: { toast: ToastEntry; onDismiss: () => void }) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (toast.duration <= 0 || paused) return;
    const timer = setTimeout(onDismiss, toast.duration);
    return () => clearTimeout(timer);
  }, [toast.duration, paused, onDismiss]);

  return (
    <div
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="pointer-events-auto flex w-full max-w-sm animate-sheet-in items-start gap-3 rounded-lg border border-line bg-surface-raised py-3 pr-1.5 pl-3.5 text-sm shadow-overlay"
    >
      <Icon name={toneIcon[toast.tone]} size={18} className={cn("mt-0.5 shrink-0", toneColor[toast.tone])} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
        <p className="font-medium text-fg">{toast.title}</p>
        {toast.description && <p className="text-fg-muted">{toast.description}</p>}
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={`Fermer : ${toast.title}`}
        className="-my-1.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-fg-subtle hover:bg-surface-hover hover:text-fg"
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

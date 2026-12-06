import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type PillTone = "neutral" | "success" | "warning" | "danger" | "info";

const tones: Record<PillTone, string> = {
  neutral: "text-fg-subtle border-line bg-surface-raised",
  success: "text-success border-success/30 bg-success/10",
  warning: "text-warning border-warning/30 bg-warning/10",
  danger: "text-danger border-danger/30 bg-danger/10",
  info: "text-info border-info/30 bg-info/10",
};

/** Small status label with a colored dot. Color is never the only signal: the text states the status. */
export function Pill({
  tone = "neutral",
  pulse = false,
  className,
  children,
}: {
  tone?: PillTone;
  pulse?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium tracking-wide uppercase",
        tones[tone],
        className,
      )}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full bg-current", pulse && "animate-shimmer")} />
      {children}
    </span>
  );
}

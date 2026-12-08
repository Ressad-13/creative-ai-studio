import { cn } from "@/lib/cn";

interface ProgressProps {
  /** 0 to 100. Omit for an indeterminate bar (work of unknown length). */
  value?: number;
  /** Accessible name, e.g. "Uploading photo.jpg". */
  label: string;
  /** Visible value text next to the label. */
  showValue?: boolean;
  tone?: "accent" | "success" | "warning" | "danger";
  className?: string;
}

const toneClass = { accent: "bg-accent", success: "bg-success", warning: "bg-warning", danger: "bg-danger" } as const;

/** Linear progress bar (role="progressbar"). Only show values that come from real work. */
export function Progress({ value, label, showValue = false, tone = "accent", className }: ProgressProps) {
  const determinate = typeof value === "number" && Number.isFinite(value);
  const clamped = determinate ? Math.min(100, Math.max(0, value)) : 0;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {showValue && (
        <div className="flex justify-between text-xs text-fg-muted">
          <span>{label}</span>
          {determinate && <span className="font-mono tabular-nums text-fg">{Math.round(clamped)} %</span>}
        </div>
      )}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={determinate ? 0 : undefined}
        aria-valuemax={determinate ? 100 : undefined}
        aria-valuenow={determinate ? Math.round(clamped) : undefined}
        className="relative h-1.5 w-full overflow-hidden rounded-full bg-surface-hover"
      >
        <div
          className={cn(
            "absolute inset-y-0 left-0 rounded-full transition-[width] duration-(--duration-slow) ease-standard",
            toneClass[tone],
            !determinate && "w-2/5 animate-indeterminate",
          )}
          style={determinate ? { width: `${clamped}%` } : undefined}
        />
      </div>
    </div>
  );
}

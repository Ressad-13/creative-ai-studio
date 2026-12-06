import type { ReactNode, Ref } from "react";
import { cn } from "@/lib/cn";
import { Icon, type IconName } from "./icon";

export type AlertTone = "danger" | "success" | "info" | "warning";

const tones: Record<AlertTone, { classes: string; icon: IconName }> = {
  danger: { classes: "border-danger/35 bg-danger/10", icon: "alert" },
  warning: { classes: "border-warning/35 bg-warning/10", icon: "alert" },
  success: { classes: "border-success/35 bg-success/10", icon: "check" },
  info: { classes: "border-info/35 bg-info/10", icon: "info" },
};

const iconColor: Record<AlertTone, string> = {
  danger: "text-danger",
  warning: "text-warning",
  success: "text-success",
  info: "text-info",
};

interface AlertProps {
  id?: string;
  tone?: AlertTone;
  title?: string;
  children?: ReactNode;
  className?: string;
  /** Focus target for error summaries (tabIndex -1 is set). */
  ref?: Ref<HTMLDivElement>;
}

/**
 * Inline message. Errors use role="alert" (announced immediately), other
 * tones role="status". The icon is decorative: the text carries the meaning.
 */
export function Alert({ id, tone = "info", title, children, className, ref }: AlertProps) {
  return (
    <div
      ref={ref}
      id={id}
      tabIndex={-1}
      role={tone === "danger" ? "alert" : "status"}
      className={cn("flex gap-3 rounded-md border px-3.5 py-3 text-sm text-fg outline-none", tones[tone].classes, className)}
    >
      <Icon name={tones[tone].icon} size={18} className={cn("mt-0.5 shrink-0", iconColor[tone])} />
      <div className="flex min-w-0 flex-col gap-1">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className="text-fg-muted">{children}</div>}
      </div>
    </div>
  );
}

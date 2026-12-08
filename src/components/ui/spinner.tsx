import { cn } from "@/lib/cn";

/**
 * Indeterminate spinner. Decorative by default (the surrounding text or
 * aria-busy carries the state); pass a label to announce it as a status.
 * Under reduced motion it stays still (a partial ring).
 */
export function Spinner({ size = 20, label, className }: { size?: number; label?: string; className?: string }) {
  const svg = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      focusable="false"
      className={cn("animate-spin", className)}
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
  if (!label) return svg;
  return (
    <span role="status" className="inline-flex items-center gap-2">
      {svg}
      <span className="sr-only">{label}</span>
    </span>
  );
}

import { cn } from "@/lib/cn";

/** Neutral placeholder block for loading states. Animation is disabled under reduced motion. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-shimmer rounded-md bg-surface-raised", className)} />;
}

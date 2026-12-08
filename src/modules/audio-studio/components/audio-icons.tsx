import type { SVGProps } from "react";

/**
 * Audio studio icons, drawn in the same stroke style as src/components/ui/icon.tsx
 * (24×24 grid, 1.75 stroke). Kept in the module so the shared icon set is not
 * changed by this track.
 */
const paths = {
  zoomIn: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m20.5 20.5-5.4-5.4M10.5 7.5v6M7.5 10.5h6" />
    </>
  ),
  zoomOut: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m20.5 20.5-5.4-5.4M7.5 10.5h6" />
    </>
  ),
  stop: <rect x="6" y="6" width="12" height="12" rx="1.5" />,
  region: (
    <>
      <path d="M5 4v16M19 4v16" />
      <path d="M5 9h14M5 15h14" />
    </>
  ),
  tag: (
    <>
      <path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3-8.7 8.7-8.3-8.3Z" />
      <path d="M8 8h0" />
    </>
  ),
  levels: <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4" />,
  trim: <path d="M7 4v16M17 4v16M3 12h4M17 12h4" />,
  reset: (
    <>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
      <path d="M3.5 4v4.5H8" />
    </>
  ),
} as const;

export type AudioIconName = keyof typeof paths;

export function AudioIcon({ name, size = 20, ...props }: { name: AudioIconName; size?: number } & Omit<SVGProps<SVGSVGElement>, "children">) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
      {...props}
    >
      {paths[name]}
    </svg>
  );
}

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
  scissors: (
    <>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <path d="M8 7.5 20 17M8 16.5 20 7" />
    </>
  ),
  join: <path d="M4 8h6v8H4zM14 8h6v8h-6zM10 12h4" />,
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6" />
    </>
  ),
  record: <circle cx="12" cy="12" r="6" />,
  track: <path d="M3 7h18M3 12h18M3 17h18M7 5v4M15 10v4M10 15v4" />,
  assemble: <path d="M3 9h5v6H3zM9.5 9h5v6h-5zM16 9h5v6h-5z" />,
  waveform: <path d="M3 12h2M7 8v8M10 5v14M13 9v6M16 7v10M19 10v4M21 12h0" />,
  headphones: (
    <>
      <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
      <rect x="3.5" y="14" width="4" height="6" rx="1.5" />
      <rect x="16.5" y="14" width="4" height="6" rx="1.5" />
    </>
  ),
  muted: (
    <>
      <path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" />
      <path d="m16 9.5 5 5M21 9.5l-5 5" />
    </>
  ),
  sparkle: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" />,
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

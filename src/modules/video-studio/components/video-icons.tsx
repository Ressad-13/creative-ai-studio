import type { SVGProps } from "react";

/**
 * Video studio icons, drawn in the same stroke style as src/components/ui/icon.tsx
 * (24×24 grid, 1.75 stroke). Kept in the module so the shared icon set is not
 * changed by this track.
 */
const paths = {
  text: <path d="M5 6.5V5h14v1.5M12 5v14M9 19h6" />,
  subtitle: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M7 15h4M13 15h4M7 11.5h10" />
    </>
  ),
  split: (
    <>
      <circle cx="6" cy="6.5" r="2.5" />
      <circle cx="6" cy="17.5" r="2.5" />
      <path d="M8 8.2 20 18M8 15.8 20 6" />
    </>
  ),
  volume: (
    <>
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />
    </>
  ),
  mute: (
    <>
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      <path d="m16 9.5 5 5M21 9.5l-5 5" />
    </>
  ),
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
  trimStart: <path d="M7 4v16M11 8l4 4-4 4M15 12h5" />,
  trimEnd: <path d="M17 4v16M13 8l-4 4 4 4M9 12H4" />,
  nudgeLeft: <path d="M15 6l-6 6 6 6" />,
  nudgeRight: <path d="M9 6l6 6-6 6" />,
  trackUp: <path d="M12 19V5M6 11l6-6 6 6" />,
  trackDown: <path d="M12 5v14M6 13l6 6 6-6" />,
  toStart: <path d="M6 5v14M18 6 9 12l9 6z" />,
  magnet: <path d="M6 4v8a6 6 0 0 0 12 0V4M6 8h4M14 8h4M10 4v8a2 2 0 0 0 4 0V4" />,
} as const;

export type VideoIconName = keyof typeof paths;

export function VideoIcon({ name, size = 20, ...props }: { name: VideoIconName; size?: number } & Omit<SVGProps<SVGSVGElement>, "children">) {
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

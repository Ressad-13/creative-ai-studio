import type { SVGProps } from "react";

/**
 * Photo studio icons, drawn in the same stroke style as src/components/ui/icon.tsx
 * (24×24 grid, 1.75 stroke). Kept in the module so the shared icon set is not
 * changed by this track.
 */
const paths = {
  sliders: <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4" />,
  crop: <path d="M6 2.5V18h15.5M2.5 6H18v15.5" />,
  rotate: (
    <>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9" />
      <path d="M4.5 4v5h5" />
    </>
  ),
  rotateLeft: (
    <>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9" />
      <path d="M19.5 4v5h-5" />
    </>
  ),
  flipHorizontal: <path d="M12 3v18M9 6 3.5 18H9V6ZM15 6l5.5 12H15V6Z" />,
  flipVertical: <path d="M3 12h18M6 9 18 3.5V9H6ZM6 15l12 5.5V15H6Z" />,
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
  fit: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  actualSize: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M8 10v5M13 10v5M10.5 10.5h0M10.5 14.5h0" />
    </>
  ),
  compare: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M12 2.5v19" />
    </>
  ),
  curves: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="2" />
      <path d="M6 18c4 0 4-12 12-12" />
    </>
  ),
  mixer: (
    <>
      <circle cx="9" cy="9" r="5.5" />
      <circle cx="15" cy="9" r="5.5" />
      <circle cx="12" cy="14.5" r="5.5" />
    </>
  ),
  grade: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4" />
      <circle cx="14.5" cy="9.5" r="1.5" />
    </>
  ),
  layers: <path d="m12 3.5 8.5 4.5-8.5 4.5L3.5 8 12 3.5ZM3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5" />,
  brush: (
    <>
      <path d="M19.5 4.5 11 13" />
      <path d="M10 14c-2 0-3.5 1.5-3.5 3.5 0 1-.7 2-2 2.5 3.5 1 7.5-.5 7.5-4 0-1-.9-2-2-2Z" />
    </>
  ),
  eraser: <path d="m7 20 -3.3-3.3a1.5 1.5 0 0 1 0-2.1L13.6 4.7a1.5 1.5 0 0 1 2.1 0l4.6 4.6a1.5 1.5 0 0 1 0 2.1L11 20H7ZM20 20h-9M9 10l5 5" />,
  linear: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="2" />
      <path d="M3.5 9h17M3.5 15h17" strokeDasharray="2 2.5" />
    </>
  ),
  radial: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="2" />
      <ellipse cx="12" cy="12" rx="5" ry="4" />
    </>
  ),
  heal: (
    <>
      <rect x="3" y="8.5" width="18" height="7" rx="3.5" transform="rotate(-45 12 12)" />
      <path d="M11 11h0M13 13h0M11 13h0M13 11h0" />
    </>
  ),
  download: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M4.5 19.5h15" />,
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.75" />
    </>
  ),
  eyeOff: <path d="M3.5 3.5l17 17M10 6c.6-.1 1.3-.2 2-.2 6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.7 3.4M6.6 7.5C4 9.3 2.5 12 2.5 12S6 18.5 12 18.5c1.6 0 3-.4 4.2-1.1M9.9 10a2.8 2.8 0 0 0 4 4" />,
  arrowUp: <path d="M12 19V5M6.5 10.5 12 5l5.5 5.5" />,
  arrowDown: <path d="M12 5v14M6.5 13.5 12 19l5.5-5.5" />,
  trash: <path d="M4.5 6.5h15M9.5 6.5V4.5h5v2M6.5 6.5l1 13h9l1-13M10 10.5v6M14 10.5v6" />,
  reset: (
    <>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
      <path d="M3.5 4v4.5H8" />
    </>
  ),
} as const;

export type PhotoIconName = keyof typeof paths;

export function PhotoIcon({ name, size = 20, ...props }: { name: PhotoIconName; size?: number } & Omit<SVGProps<SVGSVGElement>, "children">) {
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

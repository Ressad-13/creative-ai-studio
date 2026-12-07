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

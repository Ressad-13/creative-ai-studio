import type { SVGProps } from "react";

/**
 * Additional icons of the in-house stroke set (same 24×24 grid and 1.75
 * stroke as icon.tsx), for editing actions. Kept in a separate file so that
 * parallel branches do not edit icon.tsx at the same time; they can be
 * folded into icon.tsx later.
 */
const paths = {
  plus: <path d="M12 5v14M5 12h14" />,
  undo: (
    <>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </>
  ),
  redo: (
    <>
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
      <path d="M15.5 8.5V5A1.5 1.5 0 0 0 14 3.5H5A1.5 1.5 0 0 0 3.5 5v9A1.5 1.5 0 0 0 5 15.5h3.5" />
    </>
  ),
  restore: (
    <>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
      <path d="M3.5 4v4.5H8" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 11A8 8 0 0 0 5.3 6.7L4 8M4 13a8 8 0 0 0 14.7 4.3L20 16" />
      <path d="M4 3.5V8h4.5M20 20.5V16h-4.5" />
    </>
  ),
  history: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  bookmark: <path d="M6.5 4.5A1.5 1.5 0 0 1 8 3h8a1.5 1.5 0 0 1 1.5 1.5V21L12 17l-5.5 4V4.5Z" />,
  pencil: (
    <>
      <path d="M15.5 4.5 19.5 8.5 8.5 19.5H4.5v-4L15.5 4.5Z" />
      <path d="m13 7 4 4" />
    </>
  ),
} as const;

export type ActionIconName = keyof typeof paths;

interface ActionIconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  name: ActionIconName;
  /** Accessible label. When omitted the icon is decorative and hidden from assistive tech. */
  label?: string;
  size?: number;
}

export function ActionIcon({ name, label, size = 20, ...props }: ActionIconProps) {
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
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      {...props}
    >
      {paths[name]}
    </svg>
  );
}

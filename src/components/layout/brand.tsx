import Link from "next/link";
import { appConfig } from "@/config/app";

export function Brand() {
  return (
    <Link
      href="/"
      className="flex min-h-11 items-center gap-2.5 rounded-md pr-2"
      aria-label={`${appConfig.name}, dashboard`}
    >
      <span
        aria-hidden
        className="grid size-7 place-items-center rounded-[7px] bg-linear-135 from-accent to-highlight"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" focusable="false">
          <path
            d="M11.6 4.2A4.9 4.9 0 1 0 11.6 11.8"
            fill="none"
            stroke="var(--accent-contrast)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="12" cy="8" r="1.4" fill="var(--accent-contrast)" />
        </svg>
      </span>
      <span className="flex flex-col leading-none">
        <span className="text-[13px] font-semibold tracking-tight text-fg">{appConfig.name}</span>
        <span className="mt-1 font-mono text-[10px] text-fg-subtle">v{appConfig.version}</span>
      </span>
    </Link>
  );
}

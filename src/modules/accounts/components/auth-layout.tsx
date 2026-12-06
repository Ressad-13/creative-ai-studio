import type { ReactNode } from "react";

interface AuthLayoutProps {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

/** Centered, single-column frame for the account pages (mobile first). */
export function AuthLayout({ title, description, children, footer }: AuthLayoutProps) {
  return (
    <div className="mx-auto flex w-full max-w-md animate-fade-in flex-col gap-6 px-4 py-8 sm:py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
        {description && <p className="text-sm leading-relaxed text-fg-muted">{description}</p>}
      </header>
      <div className="rounded-lg border border-line bg-surface p-5 shadow-panel sm:p-6">{children}</div>
      {footer && <div className="text-center text-sm text-fg-muted">{footer}</div>}
    </div>
  );
}

export const textLinkClasses =
  "inline-flex min-h-11 items-center font-medium text-accent underline-offset-4 hover:text-accent-hover hover:underline";

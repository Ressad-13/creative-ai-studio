import type { ReactNode } from "react";

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}

export function PageHeader({ eyebrow, title, description, actions }: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-2xl">
        {eyebrow && (
          <p className="mb-2 text-xs font-semibold tracking-eyebrow text-fg-subtle uppercase">{eyebrow}</p>
        )}
        <h1 className="font-display text-[40px] leading-none tracking-tight text-fg sm:text-5xl">{title}</h1>
        {description && <p className="mt-3 text-[15px] leading-relaxed text-fg-subtle">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
    </header>
  );
}

/** Standard content width and padding for workspace pages. */
export function PageContainer({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-6xl animate-fade-in flex-col gap-8 px-5 pt-5 pb-8 sm:px-6 sm:py-8 lg:px-10 lg:py-10">
      {children}
    </div>
  );
}

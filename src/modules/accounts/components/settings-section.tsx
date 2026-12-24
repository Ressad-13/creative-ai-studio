import type { ReactNode } from "react";

/**
 * A titled settings group, exposed as a named region (aria-labelledby). Plain
 * section with a divider (no card), like the settings of a native app.
 */
export function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="scroll-mt-20 border-t border-line pt-6" id={`${id}-section`}>
      <h2 id={id} className="text-lg font-semibold tracking-tight text-fg">
        {title}
      </h2>
      {description ? <p className="mt-1 text-sm text-fg-subtle">{description}</p> : null}
      <div className="mt-4 flex flex-col gap-4 text-sm text-fg-muted">{children}</div>
    </section>
  );
}

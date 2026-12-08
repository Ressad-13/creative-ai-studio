import type { ReactNode } from "react";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";

/** A titled settings card, exposed as a named region (aria-labelledby). */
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
    <section aria-labelledby={id} className="scroll-mt-20" id={`${id}-section`}>
      <Card>
        <CardHeader>
          <CardTitle id={id} className="text-base">
            {title}
          </CardTitle>
          {description ? <p className="mt-1 text-sm text-fg-muted">{description}</p> : null}
        </CardHeader>
        <CardBody className="flex flex-col gap-4">{children}</CardBody>
      </Card>
    </section>
  );
}

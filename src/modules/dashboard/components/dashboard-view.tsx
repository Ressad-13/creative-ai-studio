import { PageContainer, PageHeader } from "@/components/layout/page-header";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { appConfig } from "@/config/app";
import { moduleGroupLabels, modules } from "@/config/modules";
import { cn } from "@/lib/cn";
import type { ModuleGroup } from "@/types/module";
import { foundationStatus } from "../foundation-status";
import { BackendStatus } from "./backend-status";
import { ModuleCard } from "./module-card";

const groups: ModuleGroup[] = ["create", "generate", "manage", "system"];

export function DashboardView() {
  const completedFoundation = foundationStatus.filter((item) => item.done).length;

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Dashboard"
        title="Creative workspace"
        description={appConfig.description}
      />

      <div
        role="note"
        className="flex gap-3 rounded-lg border border-info/25 bg-info/8 px-4 py-3 text-sm text-fg-muted"
      >
        <Icon name="info" className="mt-0.5 shrink-0 text-info" />
        <p>
          <span className="font-medium text-fg">Foundation build.</span> No creative engine is
          available yet. Each workspace below shows its planned scope and the roadmap phase in which
          it is scheduled.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2 lg:self-start">
          <CardHeader>
            <CardTitle>Projects</CardTitle>
          </CardHeader>
          <CardBody>
            <div className="flex flex-col items-center justify-center gap-3 rounded-md border border-dashed border-line px-6 py-10 text-center">
              <span className="grid size-11 place-items-center rounded-full bg-surface-raised text-fg-subtle">
                <Icon name="projects" />
              </span>
              <div>
                <p className="font-medium text-fg">No projects yet</p>
                <p className="mt-1 max-w-sm text-fg-muted">
                  Project creation, saving and reopening are scheduled for roadmap stage 1B (shared backend) and phase 2 (web application).
                </p>
              </div>
            </div>
          </CardBody>
        </Card>

        <div className="flex flex-col gap-6">
          <BackendStatus />
          <Card>
            <CardHeader>
              <CardTitle>Foundation</CardTitle>
              <span className="font-mono text-xs text-fg-subtle">
                {completedFoundation}/{foundationStatus.length}
              </span>
            </CardHeader>
            <CardBody>
              <ul className="flex flex-col gap-2.5">
                {foundationStatus.map((item) => (
                  <li key={item.label} className="flex items-start gap-2.5">
                    <span
                      className={cn(
                        "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border",
                        item.done ? "border-success/40 bg-success/15 text-success" : "border-line",
                      )}
                    >
                      {item.done && <Icon name="check" size={10} strokeWidth={3} />}
                    </span>
                    <span className={item.done ? "text-fg" : "text-fg-subtle"}>
                      {item.label}
                      <span className="sr-only">{item.done ? " (done)" : " (not started)"}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        </div>
      </div>

      {groups.map((group) => {
        const items = modules.filter((module) => module.group === group);
        return (
          <section key={group} aria-labelledby={`group-${group}`} className="flex flex-col gap-3">
            <h2
              id={`group-${group}`}
              className="text-xs font-semibold tracking-[0.08em] text-fg-subtle uppercase"
            >
              {moduleGroupLabels[group]}
            </h2>
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((module) => (
                <li key={module.id}>
                  <ModuleCard module={module} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </PageContainer>
  );
}

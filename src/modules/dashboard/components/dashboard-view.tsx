import Link from "next/link";
import { PageContainer, PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { StatusBadge } from "@/components/ui/status-badge";
import { moduleStatusLabels, modules } from "@/config/modules";
import type { ModuleDefinition } from "@/types/module";
import { projectRoutes } from "@/modules/projects/routes";
import { BackendStatus } from "./backend-status";
import { MediaSummary } from "./media-summary";
import { ModuleCard } from "./module-card";
import { QuickCreate } from "./quick-create";
import { RecentProjects } from "./recent-projects";
import { InstallCard } from "@/components/pwa/install-card";

const studios = modules.filter((module) => module.group === "create" || module.group === "generate");
const tools = modules.filter((module) => module.group === "manage" || module.group === "system");
const workingStudios = modules.filter((module) => module.status !== "not_started");

/**
 * Dashboard: real data only. Recent projects and the latest files come from
 * the projects and media APIs; the studios and their statuses from
 * src/config/modules.ts. No totals, activity feed or assistant are shown
 * because no API provides them yet.
 */
export function DashboardView() {
  return (
    <PageContainer>
      <PageHeader
        eyebrow="Dashboard"
        title="Creative workspace"
        description="Your projects, your media and the studios of Creative AI Studio, with their real status."
        actions={
          <>
            <ButtonLink href="/media-library" variant="secondary">
              <Icon name="upload" size={18} />
              Upload media
            </ButtonLink>
            <ButtonLink href={projectRoutes.list}>
              <Icon name="plus" size={18} />
              New project
            </ButtonLink>
          </>
        }
      />

      <div className="lg:hidden">
        <QuickCreate />
      </div>

      <div
        role="note"
        className="flex gap-3 rounded-lg border border-line bg-surface px-4 py-3 text-sm text-fg-muted shadow-panel"
      >
        <Icon name="info" className="mt-0.5 shrink-0 text-info" />
        <p>
          <span className="font-medium text-fg">Early build.</span>{" "}
          {listNames(workingStudios)} {workingStudios.length === 1 ? "is" : "are"}{" "}
          {moduleStatusLabels.in_progress.toLowerCase()}. AI generation and the AI Creative Director need an AI engine
          configured on the server; the other studios are not available yet.
        </p>
      </div>

      <InstallCard />

      <div className="grid gap-6 lg:grid-cols-3">
        <RecentProjects />
        <div className="flex flex-col gap-6">
          <MediaSummary />
          <BackendStatus />
        </div>
      </div>

      <section aria-labelledby="studios-title" className="flex flex-col gap-3">
        <SectionTitle id="studios-title">Studios</SectionTitle>
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {studios.map((module) => (
            <li key={module.id}>
              <ModuleCard module={module} featured={module.status !== "not_started"} />
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="tools-title" className="flex flex-col gap-3">
        <SectionTitle id="tools-title">Library and tools</SectionTitle>
        <ul className="grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2">
          {tools.map((module) => (
            <li key={module.id} className="bg-surface">
              <ToolRow module={module} />
            </li>
          ))}
        </ul>
      </section>
    </PageContainer>
  );
}

function SectionTitle({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="text-2xs font-semibold tracking-eyebrow text-fg-subtle uppercase">
      {children}
    </h2>
  );
}

function ToolRow({ module }: { module: ModuleDefinition }) {
  return (
    <Link
      href={`/${module.id}`}
      className="group flex min-h-16 items-center gap-3 px-4 py-3 transition-colors duration-(--duration-fast) hover:bg-surface-hover"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-md border border-line bg-surface-raised text-fg-muted group-hover:text-accent-fg">
        <Icon name={module.icon} size={18} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-fg">{module.name}</span>
        <span className="truncate text-xs text-fg-muted">{module.summary}</span>
      </span>
      <StatusBadge status={module.status} />
    </Link>
  );
}

function listNames(items: readonly ModuleDefinition[]): string {
  const names = items.map((module) => module.name);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

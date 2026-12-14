"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { PageContainer, PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { signInWithReturn } from "@/modules/accounts/routes";
import { formatDateTime } from "@/modules/projects/format";
import { SessionGate } from "@/modules/projects/components/session-gate";
import { mediaApiFor } from "@/services/media/session-media-api";
import { catalogOf, type Catalog } from "@/services/workflows/graph";
import type { NodeTypeSpec, Run, Workflow } from "@/services/workflows/types";
import { createWorkflowService, describeWorkflowError, type WorkflowService } from "@/services/workflows/workflows-api";
import { RunStatusPill } from "./run-status";
import { WorkflowEditor } from "./workflow-editor";

export const workflowStudioRoute = "/workflow-studio";

/** /workflow-studio: the user's workflows, their runs, and the node editor. */
export function WorkflowStudioView() {
  return (
    <PageContainer>
      <PageHeader
        eyebrow="Automate"
        title="Workflow Studio"
        description="Chain real image operations (resize, crop, rotate, format, adjustments, watermark) into workflows that save new images to your library. Originals are never changed."
      />
      <SessionGate returnPath={workflowStudioRoute}>{() => <WithService />}</SessionGate>
    </PageContainer>
  );
}

function WithService() {
  const { manager } = useSession();
  const service = useMemo(() => (manager ? createWorkflowService(manager) : null), [manager]);
  const media = useMemo(() => (manager ? mediaApiFor(manager) : null), [manager]);
  if (!service || !media) return <Skeleton className="h-40" />;
  return <Studio service={service} mediaApi={media} />;
}

type Loaded = { status: "loading" } | { status: "error"; message: string; sessionEnded: boolean } | { status: "ready"; types: NodeTypeSpec[]; workflows: Workflow[]; runs: Run[] };

/** What the editor opens: a saved workflow, or a new one. */
type Opened = { kind: "new" } | { kind: "saved"; workflow: Workflow } | null;

function Studio({ service, mediaApi }: { service: WorkflowService; mediaApi: ReturnType<typeof mediaApiFor> }) {
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [opened, setOpened] = useState<Opened>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([service.nodeTypes(controller.signal), service.list(controller.signal), service.runs(null, controller.signal)]).then(
      ([types, workflows, runs]) => setLoaded({ status: "ready", types, workflows, runs }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const described = describeWorkflowError(error);
        setLoaded({ status: "error", message: described.message, sessionEnded: described.sessionEnded });
      },
    );
    return () => controller.abort();
  }, [service, attempt]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  const catalog: Catalog | null = useMemo(() => (loaded.status === "ready" ? catalogOf(loaded.types) : null), [loaded]);

  if (loaded.status === "loading") {
    return (
      <div role="status" className="flex flex-col gap-3">
        <span className="sr-only">Loading your workflows…</span>
        <Skeleton className="h-24" />
        <Skeleton className="h-48" />
      </div>
    );
  }
  if (loaded.status === "error") {
    return (
      <div className="flex flex-col items-start gap-3">
        <Alert tone="danger" title="We could not load Workflow Studio">
          {loaded.message}
        </Alert>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => {
              setLoaded({ status: "loading" });
              reload();
            }}>
            Try again
          </Button>
          {loaded.sessionEnded && (
            <ButtonLink href={signInWithReturn(workflowStudioRoute)} variant="secondary">
              Sign in again
            </ButtonLink>
          )}
        </div>
      </div>
    );
  }

  if (opened && catalog) {
    return (
      <WorkflowEditor
        key={opened.kind === "saved" ? opened.workflow.id : "new"}
        service={service}
        mediaApi={mediaApi}
        catalog={catalog}
        types={loaded.types}
        initial={opened.kind === "saved" ? opened.workflow : null}
        onClose={() => {
          setOpened(null);
          reload();
        }}
      />
    );
  }

  async function remove(workflow: Workflow) {
    if (!window.confirm(`Delete “${workflow.name}” and its runs? Images already saved stay in your library.`)) return;
    try {
      await service.remove(workflow.id);
      setNotice(`“${workflow.name}” was deleted.`);
      reload();
    } catch (error) {
      setNotice(describeWorkflowError(error).message);
    }
  }

  const aiUnavailable = loaded.types.find((type) => type.category === "ai" && !type.available);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section aria-labelledby="workflows-title" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="workflows-title" className="text-lg font-semibold">
            Your workflows
          </h2>
          <Button onClick={() => setOpened({ kind: "new" })}>
            <Icon name="plus" size={18} />
            New workflow
          </Button>
        </div>
        {notice && (
          <p role="status" className="text-sm text-fg-muted">
            {notice}
          </p>
        )}
        {aiUnavailable && (
          <Alert tone="info" title="AI generation is not available on this server">
            {aiUnavailable.unavailable_reason} The AI generation node is listed but cannot run; every other node processes your images for real.
          </Alert>
        )}
        {loaded.workflows.length === 0 ? (
          <EmptyState
            icon="layers"
            title="No workflows yet."
            description="Create one: start from an image of your library, add steps, and save the result as a new image."
            actions={<Button onClick={() => setOpened({ kind: "new" })}>New workflow</Button>}
          />
        ) : (
          <ul aria-label="Workflows" className="flex flex-col gap-2">
            {loaded.workflows.map((workflow) => (
              <li key={workflow.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface-raised p-3">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate font-medium">{workflow.name}</span>
                  <span className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                    <span>{workflow.graph.nodes.length} nodes</span>
                    <span aria-hidden="true">·</span>
                    <span>Changed {formatDateTime(workflow.updated_at)}</span>
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {workflow.trigger === "media_import" && <Pill tone="info">Runs on import</Pill>}
                    {workflow.validation.valid ? <Pill tone="success">Ready to run</Pill> : <Pill tone="warning">Needs fixes</Pill>}
                  </span>
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => setOpened({ kind: "saved", workflow })} aria-label={`Open ${workflow.name}`}>
                    Open
                  </Button>
                  <Button variant="dangerOutline" onClick={() => remove(workflow)} aria-label={`Delete ${workflow.name}`}>
                    <Icon name="trash" size={18} />
                    <span className="sr-only sm:not-sr-only">Delete</span>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="recent-runs-title" className="flex flex-col gap-3">
        <h2 id="recent-runs-title" className="text-lg font-semibold">
          Recent runs
        </h2>
        {loaded.runs.length === 0 ? (
          <p className="text-sm text-fg-muted">No runs yet.</p>
        ) : (
          <ul aria-label="Recent runs" className="flex flex-col gap-2">
            {loaded.runs.map((run) => (
              <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-3 text-sm">
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{run.workflow_name}</span>
                  <span className="text-xs text-fg-muted">
                    {formatDateTime(run.created_at)}
                    {run.trigger === "media_import" ? " · on import" : ""}
                    {run.attempt > 1 ? ` · attempt ${run.attempt}` : ""}
                  </span>
                </span>
                <RunStatusPill status={run.status} />
              </li>
            ))}
          </ul>
        )}
        <Button variant="ghost" onClick={reload} className="self-start">
          <Icon name="refresh" size={18} />
          Refresh
        </Button>
      </section>
    </div>
  );
}

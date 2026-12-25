"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Icon } from "@/components/ui/icon";
import { Progress } from "@/components/ui/progress";
import { formatDateTime } from "@/modules/projects/format";
import type { Catalog } from "@/services/workflows/graph";
import { isActiveRun, isResumable } from "@/services/workflows/parsers";
import type { Run, Workflow } from "@/services/workflows/types";
import { describeWorkflowError, type WorkflowService } from "@/services/workflows/workflows-api";
import type { LibraryImages } from "../use-library-images";
import { MediaPicker } from "./media-picker";
import { NodeStatusPill, RunStatusPill, runStatusLabels } from "./run-status";

/** A queued or running run is re-read this often (its real state, from the API). */
export const RUN_POLL_INTERVAL_MS = 2000;

/**
 * Runs of the open workflow: start (with the input image when needed), live
 * follow-up by polling, per-node status, journal, errors, cancellation and
 * resumption from the node that failed.
 */
export function RunPanel({
  service,
  workflow,
  catalog,
  canRun,
  needsInput,
  images,
  prepare,
  onRunChange,
  onInvalid,
}: {
  service: WorkflowService;
  workflow: Workflow | null;
  catalog: Catalog;
  /** False while the local validation has errors. */
  canRun: boolean;
  needsInput: boolean;
  images: LibraryImages;
  /** Saves pending changes; resolves to the saved workflow, or null if saving failed. */
  prepare: () => Promise<Workflow | null>;
  onRunChange: (run: Run | null) => void;
  onInvalid: () => void;
}) {
  const fieldId = useId();
  const [inputMedia, setInputMedia] = useState<string | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [current, setCurrent] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const workflowId = workflow?.id ?? null;

  const show = useCallback(
    (run: Run | null) => {
      setCurrent(run);
      onRunChange(run);
      if (run) setRuns((list) => [run, ...list.filter((item) => item.id !== run.id)]);
    },
    [onRunChange],
  );

  useEffect(() => {
    if (!workflowId) return;
    const controller = new AbortController();
    service.runs(workflowId, controller.signal).then(
      (list) => setRuns(list),
      () => undefined, // The list stays empty; starting a run still works.
    );
    return () => controller.abort();
  }, [service, workflowId]);

  const currentId = current?.id;
  const active = current ? isActiveRun(current) : false;
  // Incremented after every read, so polling continues even when nothing changed.
  const [polls, setPolls] = useState(0);
  useEffect(() => {
    if (!currentId || !active) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      service.run(currentId, controller.signal).then(
        (run) => {
          show(run);
          setPolls((count) => count + 1);
        },
        (cause: unknown) => {
          if (controller.signal.aborted) return;
          setError(describeWorkflowError(cause).message);
          setPolls((count) => count + 1);
        },
      );
    }, RUN_POLL_INTERVAL_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [service, currentId, active, polls, show]);

  async function act(action: () => Promise<Run>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      show(await action());
    } catch (cause) {
      const described = describeWorkflowError(cause);
      setError(described.message);
      if (described.invalidGraph) onInvalid();
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    if (busy) return;
    if (needsInput && !inputMedia) {
      setError("Choisis l'image à traiter : une étape « Image de la bibliothèque » n'a pas d'image à elle.");
      return;
    }
    setBusy(true);
    setError(null);
    const saved = await prepare();
    setBusy(false);
    if (!saved) return;
    await act(() => service.start(saved.id, needsInput ? inputMedia : null));
  }

  async function open(run: Run) {
    await act(() => service.run(run.id));
  }

  const label = (nodeId: string, type: string) => `${catalog.get(type)?.label ?? type} (${nodeId})`;

  return (
    <section aria-labelledby="run-title" className="flex flex-col gap-4 rounded-lg border border-line p-4">
      <h2 id="run-title" className="text-lg font-semibold">
        Lancer
      </h2>
      {needsInput && (
        <FormField id={fieldId} label="Image à traiter" hint="Utilisée par les étapes « Image de la bibliothèque » qui n'ont pas d'image à elles." required>
          {(control) => <MediaPicker images={images} value={inputMedia} onChange={setInputMedia} emptyLabel="Choisir une image…" control={control} />}
        </FormField>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={start} loading={busy} disabled={!canRun || active} aria-describedby={canRun ? undefined : `${fieldId}-blocked`}>
          <Icon name="play" size={18} />
          Lancer l&apos;automatisation
        </Button>
      </div>
      {!canRun && (
        <p id={`${fieldId}-blocked`} className="text-sm text-fg-muted">
          Corrige les problèmes de l&apos;automatisation pour la lancer.
        </p>
      )}
      {error && (
        <Alert tone="danger" title="L'exécution n'a pas pu être lancée ou mise à jour">
          {error}
        </Alert>
      )}

      {current && (
        <div className="flex flex-col gap-3" data-testid="current-run">
          <div className="flex flex-wrap items-center gap-2">
            <RunStatusPill status={current.status} />
            <span className="text-sm text-fg-muted">
              Lancée le {formatDateTime(current.created_at)}
              {current.attempt > 1 ? ` · tentative ${current.attempt}` : ""}
            </span>
          </div>
          <p role="status" aria-live="polite" className="sr-only">
            Exécution {runStatusLabels[current.status].toLowerCase()}, {current.progress} % des étapes terminées.
          </p>
          <Progress value={current.progress} label="Étapes terminées" showValue tone={current.status === "failed" ? "danger" : current.status === "succeeded" ? "success" : "accent"} />
          {current.error && (
            <Alert tone="danger" title="L'exécution a échoué">
              {current.error.node_id ? `${label(current.error.node_id, current.nodes.find((n) => n.node_id === current.error?.node_id)?.node_type ?? "")}: ` : ""}
              {current.error.message}
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            {isActiveRun(current) && (
              <Button variant="dangerOutline" onClick={() => act(() => service.cancel(current.id))} disabled={busy}>
                Annuler l&apos;exécution
              </Button>
            )}
            {isResumable(current) && (
              <Button variant="secondary" onClick={() => act(() => service.resume(current.id))} disabled={busy}>
                <Icon name="retry" size={18} />
                Reprendre à l&apos;étape en échec
              </Button>
            )}
          </div>
          <ol aria-label="Étapes de l'exécution" className="flex flex-col gap-1.5">
            {current.nodes.map((node) => (
              <li key={node.node_id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0">
                  {label(node.node_id, node.node_type)}
                  {node.width && node.height ? <span className="text-fg-muted"> · {node.width} × {node.height} px{node.format ? `, ${node.format.toUpperCase()}` : ""}</span> : null}
                  {node.error && <span className="block text-danger">{node.error.message}</span>}
                </span>
                <NodeStatusPill status={node.status} />
              </li>
            ))}
          </ol>
          {current.output_media_ids.length > 0 && (
            <p className="text-sm">
              {current.output_media_ids.length} image{current.output_media_ids.length > 1 ? "s" : ""} enregistrée{current.output_media_ids.length > 1 ? "s" : ""} dans ta{" "}
              <Link href="/media-library" className="text-accent-fg underline">
                bibliothèque
              </Link>
              .
            </p>
          )}
          {current.logs.length > 0 && (
            <details>
              <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">Journal ({current.logs.length})</summary>
              <ol aria-label="Journal" className="flex max-h-64 flex-col gap-1 overflow-auto font-mono text-xs">
                {current.logs.map((entry) => (
                  <li key={entry.id} className={entry.level === "error" ? "text-danger" : "text-fg-muted"}>
                    {new Date(entry.created_at).toLocaleTimeString("fr")} {entry.node_id ? `[${entry.node_id}] ` : ""}
                    {entry.message}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </div>
      )}

      {runs.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Exécutions de cette automatisation</h3>
          <ul aria-label="Exécutions de cette automatisation" className="flex flex-col gap-1">
            {runs.map((run) => (
              <li key={run.id}>
                <button
                  type="button"
                  onClick={() => open(run)}
                  aria-current={current?.id === run.id || undefined}
                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-sm hover:bg-surface-hover aria-[current]:bg-accent-soft"
                >
                  <span>
                    {formatDateTime(run.created_at)}
                    {run.trigger === "media_import" ? " · on import" : ""}
                  </span>
                  <RunStatusPill status={run.status} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

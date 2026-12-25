"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { describeProjectError } from "@/services/projects/errors";
import type { HistoryOutcome, ProjectsService } from "@/services/projects/projects-api";
import { HISTORY_REVERT_TYPE, type Project, type ProjectOperation } from "@/types/projects";
import { describeOperation, formatDateTime } from "../format";
import { Notice, type NoticeState } from "./notice";

interface HistoryPanelProps {
  project: Project;
  service: ProjectsService;
  /** Reloads the project from the API (new head_sequence and version). */
  reloadProject: () => Promise<unknown>;
}

type OperationsState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: ProjectOperation[]; earlierBefore: number | null };

/**
 * Operation log of the project (newest first) with Undo and Redo. Undo and
 * redo append a history.revert operation based on the current head; a
 * sequence_conflict means the head moved elsewhere, so the project and its
 * history are reloaded.
 */
export function HistoryPanel({ project, service, reloadProject }: HistoryPanelProps) {
  const head = project.head_sequence;
  const readOnly = project.deleted_at !== null;
  const [state, setState] = useState<OperationsState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [pending, setPending] = useState<"undo" | "redo" | "refresh" | null>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  /** Head at which the API answered nothing_to_undo / nothing_to_redo. */
  const [unavailable, setUnavailable] = useState<{ undo?: number; redo?: number }>({});

  useEffect(() => {
    const controller = new AbortController();
    service.listRecentOperations(project.id, { beforeSequence: head + 1, signal: controller.signal }).then(
      (page) => setState({ status: "ready", items: page.items, earlierBefore: page.earlierBefore }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: describeProjectError(error, "history").message });
      },
    );
    return () => controller.abort();
  }, [service, project.id, head, attempt]);

  const latest = state.status === "ready" && state.items[0]?.sequence === head ? state.items[0] : undefined;
  const canUndo = !readOnly && head > 0 && unavailable.undo !== head;
  // Redo is only possible right after an undo (a history.revert): a regular
  // edit at the head means nothing was undone or the redo chain was cleared.
  const canRedo = !readOnly && latest?.type === HISTORY_REVERT_TYPE && unavailable.redo !== head;

  async function refresh() {
    await reloadProject();
    setAttempt((value) => value + 1);
  }

  async function runHistory(kind: "undo" | "redo") {
    if (pending) return;
    setPending(kind);
    setNotice(null);
    try {
      const outcome: HistoryOutcome = kind === "undo" ? await service.undo(project.id, head) : await service.redo(project.id, head);
      switch (outcome.status) {
        case "applied":
          setNotice({
            tone: "success",
            title: kind === "undo" ? "Annulé" : "Rétabli",
            text: `L'opération n° ${outcome.operation.sequence} ramène le projet à l'état n° ${String(outcome.operation.parameters.to_sequence ?? "?")}.`,
          });
          await reloadProject();
          break;
        case "sequence_conflict":
          setNotice({
            tone: "warning",
            title: "L'historique a changé",
            text: "De nouvelles opérations ont été enregistrées dans un autre onglet ou sur un autre appareil. L'historique a été rechargé : réessaie.",
          });
          await refresh();
          break;
        case "nothing_to_undo":
          setUnavailable((current) => ({ ...current, undo: head }));
          setNotice({ tone: "info", title: "Il n'y a rien à annuler." });
          break;
        case "nothing_to_redo":
          setUnavailable((current) => ({ ...current, redo: head }));
          setNotice({ tone: "info", title: "Il n'y a rien à rétablir." });
          break;
      }
    } catch (error) {
      setNotice({ tone: "danger", title: kind === "undo" ? "L'annulation a échoué" : "Le rétablissement a échoué", text: describeProjectError(error, kind).message });
    } finally {
      setPending(null);
    }
  }

  async function loadEarlier() {
    if (state.status !== "ready" || state.earlierBefore === null || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const page = await service.listRecentOperations(project.id, { beforeSequence: state.earlierBefore });
      setState((current) =>
        current.status === "ready"
          ? { status: "ready", items: [...current.items, ...page.items], earlierBefore: page.earlierBefore }
          : current,
      );
    } catch (error) {
      setNotice({ tone: "danger", title: "Les opérations précédentes n'ont pas pu être chargées", text: describeProjectError(error, "history").message });
    } finally {
      setLoadingEarlier(false);
    }
  }

  return (
    <section aria-labelledby="history-title">
      <Card>
        <CardHeader className="flex-wrap">
          <div className="flex flex-col gap-1">
            <CardTitle id="history-title" className="text-base">
              Historique
            </CardTitle>
            <p className="text-xs text-fg-subtle">
              État actuel : n° {head}. Annuler et rétablir ajoutent une entrée ; rien n&apos;est effacé.
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Actualiser l'historique"
            aria-disabled={pending === "refresh" || undefined}
            onClick={async () => {
              if (pending) return;
              setPending("refresh");
              try {
                await refresh();
              } finally {
                setPending(null);
              }
            }}
          >
            <Icon name="refresh" size={18} />
          </Button>
        </CardHeader>
        <CardBody className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={!canUndo}
              aria-disabled={pending === "undo" || undefined}
              onClick={() => void runHistory("undo")}
            >
              <Icon name="undo" size={18} />
              {pending === "undo" ? "Annulation…" : "Annuler"}
            </Button>
            <Button
              variant="secondary"
              disabled={!canRedo}
              aria-disabled={pending === "redo" || undefined}
              onClick={() => void runHistory("redo")}
            >
              <Icon name="redo" size={18} />
              {pending === "redo" ? "Rétablissement…" : "Rétablir"}
            </Button>
          </div>
          {readOnly && <p className="text-sm text-fg-muted">Restaure le projet depuis la corbeille pour annuler ou rétablir.</p>}
          <Notice notice={notice} />

          {state.status === "loading" ? (
            <div role="status" aria-live="polite" className="flex flex-col gap-2">
              <span className="sr-only">Chargement de l&apos;historique…</span>
              <Skeleton className="h-12" />
              <Skeleton className="h-12" />
            </div>
          ) : state.status === "error" ? (
            <div className="flex flex-col items-start gap-3">
              <Alert tone="danger" title="L'historique n'a pas pu être chargé">
                {state.message}
              </Alert>
              <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
                Réessayer
              </Button>
            </div>
          ) : state.items.length === 0 ? (
            <p className="text-sm text-fg-muted">Aucune opération pour l&apos;instant. Les modifications faites dans les studios apparaîtront ici.</p>
          ) : (
            <>
              <ol aria-label="Opérations, les plus récentes d'abord" className="flex flex-col divide-y divide-line rounded-md border border-line">
                {state.items.map((operation) => (
                  <li key={operation.id} className="flex flex-col gap-0.5 px-3 py-2.5">
                    <span className="flex items-baseline gap-2 text-sm text-fg">
                      <span className="font-mono text-xs text-fg-subtle">#{operation.sequence}</span>
                      <span className="min-w-0 break-words">{describeOperation(operation)}</span>
                    </span>
                    <span className="text-xs text-fg-subtle">
                      {formatDateTime(operation.created_at)} · {operation.author_device ?? "Appareil inconnu"}
                    </span>
                  </li>
                ))}
              </ol>
              {state.earlierBefore !== null && (
                <Button
                  variant="secondary"
                  className="self-center"
                  aria-disabled={loadingEarlier || undefined}
                  onClick={() => void loadEarlier()}
                >
                  {loadingEarlier ? "Chargement…" : "Afficher les opérations précédentes"}
                </Button>
              )}
            </>
          )}
        </CardBody>
      </Card>
    </section>
  );
}

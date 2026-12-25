"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "@/components/ui/icon";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { describeProjectError } from "@/services/projects/errors";
import type { ProjectsService } from "@/services/projects/projects-api";
import { PROJECT_NAME_MAX_LENGTH, type Project, type ProjectVersion } from "@/types/projects";
import { formatDateTime, validateProjectName } from "../format";
import { ConfirmAction } from "./confirm-action";
import { Notice, type NoticeState } from "./notice";

interface VersionsPanelProps {
  project: Project;
  service: ProjectsService;
  reloadProject: () => Promise<unknown>;
}

type VersionsState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: ProjectVersion[]; cursor: string | null };

/** Named versions: create at the current state, list (newest first), restore and delete. */
export function VersionsPanel({ project, service, reloadProject }: VersionsPanelProps) {
  const readOnly = project.deleted_at !== null;
  const [state, setState] = useState<VersionsState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    service.listVersions(project.id, { signal: controller.signal }).then(
      (page) => setState({ status: "ready", items: page.items, cursor: page.next_cursor }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: describeProjectError(error, "versions").message });
      },
    );
    return () => controller.abort();
  }, [service, project.id, attempt]);

  function removeVersion(id: string) {
    setState((current) =>
      current.status === "ready" ? { ...current, items: current.items.filter((item) => item.id !== id) } : current,
    );
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    const error = validateProjectName(name, "un nom de version");
    setNameError(error);
    if (error) {
      nameRef.current?.focus();
      return;
    }
    setCreating(true);
    setNotice(null);
    try {
      const version = await service.createVersion(project.id, name);
      setState((current) =>
        current.status === "ready" ? { ...current, items: [version, ...current.items] } : current,
      );
      setName("");
      setNotice({ tone: "success", title: "Version enregistrée", text: `« ${version.name} » renvoie à l'état n° ${version.sequence}.` });
    } catch (cause) {
      const described = describeProjectError(cause, "create_version");
      if (described.fieldErrors.name) {
        setNameError(described.fieldErrors.name);
        nameRef.current?.focus();
      } else {
        setNotice({ tone: "danger", title: "La version n'a pas été enregistrée", text: described.message });
      }
    } finally {
      setCreating(false);
    }
  }

  async function restore(version: ProjectVersion) {
    if (pendingId) return;
    setPendingId(version.id);
    setNotice(null);
    try {
      const outcome = await service.restoreVersion(project.id, version.id, project.head_sequence);
      if (outcome.status === "applied") {
        setNotice({
          tone: "success",
          title: "Version restaurée",
          text: `« ${version.name} » a été restaurée comme opération n° ${outcome.operation.sequence}. Tu peux l'annuler.`,
        });
      } else {
        setNotice({
          tone: "warning",
          title: "L'historique a changé",
          text: "De nouvelles opérations ont été enregistrées dans un autre onglet ou sur un autre appareil. Le projet a été rechargé : réessaie.",
        });
      }
      await reloadProject();
    } catch (error) {
      const described = describeProjectError(error, "restore_version");
      if (described.notFound) removeVersion(version.id);
      setNotice({ tone: "danger", title: "La version n'a pas été restaurée", text: described.message });
    } finally {
      setPendingId(null);
    }
  }

  async function remove(version: ProjectVersion) {
    if (pendingId) return;
    setPendingId(version.id);
    setNotice(null);
    try {
      await service.deleteVersion(project.id, version.id);
      removeVersion(version.id);
      setNotice({ tone: "success", title: "Version supprimée", text: `« ${version.name} » a été supprimée. L'historique ne change pas.` });
    } catch (error) {
      const described = describeProjectError(error, "delete_version");
      if (described.notFound) removeVersion(version.id);
      setNotice({ tone: "danger", title: "La version n'a pas été supprimée", text: described.message });
    } finally {
      setPendingId(null);
    }
  }

  async function loadMore() {
    if (state.status !== "ready" || !state.cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await service.listVersions(project.id, { cursor: state.cursor });
      setState((current) =>
        current.status === "ready"
          ? { status: "ready", items: [...current.items, ...page.items], cursor: page.next_cursor }
          : current,
      );
    } catch (error) {
      setNotice({ tone: "danger", title: "La suite des versions n'a pas pu être chargée", text: describeProjectError(error, "versions").message });
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <section aria-labelledby="versions-title">
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-1">
            <CardTitle id="versions-title" className="text-base">
              Versions
            </CardTitle>
            <p className="text-xs text-fg-subtle">Nomme l&apos;état actuel pour y revenir plus tard.</p>
          </div>
        </CardHeader>
        <CardBody className="flex flex-col gap-4">
          {readOnly ? (
            <p className="text-sm text-fg-muted">Restaure le projet depuis la corbeille pour enregistrer ou restaurer des versions.</p>
          ) : (
            <form noValidate aria-label="Nouvelle version" onSubmit={handleCreate} className="flex flex-col gap-3 sm:flex-row sm:items-start">
              <FormField id="version-name" label="Nom de la version" required error={nameError} className="flex-1">
                {(control) => (
                  <Input
                    {...control}
                    ref={nameRef}
                    name="version-name"
                    autoComplete="off"
                    maxLength={PROJECT_NAME_MAX_LENGTH * 2}
                    value={name}
                    onChange={(event) => {
                      setName(event.target.value);
                      setNameError(null);
                    }}
                  />
                )}
              </FormField>
              <Button type="submit" className="sm:mt-7" aria-disabled={creating || undefined}>
                <Icon name="bookmark" size={18} />
                {creating ? "Enregistrement…" : "Enregistrer la version"}
              </Button>
            </form>
          )}
          <Notice notice={notice} />

          {state.status === "loading" ? (
            <div role="status" aria-live="polite" className="flex flex-col gap-2">
              <span className="sr-only">Chargement des versions…</span>
              <Skeleton className="h-14" />
            </div>
          ) : state.status === "error" ? (
            <div className="flex flex-col items-start gap-3">
              <Alert tone="danger" title="Les versions n'ont pas pu être chargées">
                {state.message}
              </Alert>
              <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
                Réessayer
              </Button>
            </div>
          ) : state.items.length === 0 ? (
            <p className="text-sm text-fg-muted">Aucune version enregistrée pour l&apos;instant.</p>
          ) : (
            <>
              <ul aria-label="Versions enregistrées, les plus récentes d'abord" className="flex flex-col divide-y divide-line rounded-md border border-line">
                {state.items.map((version) => (
                  <li key={version.id} className="flex flex-col gap-3 px-3 py-3">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm font-medium break-words text-fg">{version.name}</span>
                      <span className="text-xs text-fg-subtle">
                        State #{version.sequence} · {formatDateTime(version.created_at)}
                      </span>
                    </div>
                    {!readOnly && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="secondary"
                          aria-label={`Restaurer la version ${version.name}`}
                          aria-disabled={pendingId === version.id || undefined}
                          onClick={() => void restore(version)}
                        >
                          <Icon name="restore" size={18} />
                          {pendingId === version.id ? "En cours…" : "Restaurer"}
                        </Button>
                        <ConfirmAction
                          label="Supprimer"
                          ariaLabel={`Supprimer la version ${version.name}`}
                          question={`Supprimer la version « ${version.name} » ? L'historique est conservé.`}
                          confirmLabel="Supprimer la version"
                          pendingLabel="Suppression…"
                          pending={pendingId === version.id}
                          onConfirm={() => void remove(version)}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {state.cursor && (
                <Button variant="secondary" className="self-center" aria-disabled={loadingMore || undefined} onClick={() => void loadMore()}>
                  {loadingMore ? "Chargement…" : "Afficher plus de versions"}
                </Button>
              )}
            </>
          )}
        </CardBody>
      </Card>
    </section>
  );
}

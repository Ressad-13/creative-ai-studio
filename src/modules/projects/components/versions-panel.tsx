"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ActionIcon } from "@/components/ui/action-icon";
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
    const error = validateProjectName(name, "a version name");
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
      setNotice({ tone: "success", title: "Version saved", text: `"${version.name}" points to state #${version.sequence}.` });
    } catch (cause) {
      const described = describeProjectError(cause, "create_version");
      if (described.fieldErrors.name) {
        setNameError(described.fieldErrors.name);
        nameRef.current?.focus();
      } else {
        setNotice({ tone: "danger", title: "The version was not saved", text: described.message });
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
          title: "Version restored",
          text: `"${version.name}" was restored as operation #${outcome.operation.sequence}. You can undo it.`,
        });
      } else {
        setNotice({
          tone: "warning",
          title: "The history changed",
          text: "New operations were saved in another tab or on another device. The project has been reloaded: try again.",
        });
      }
      await reloadProject();
    } catch (error) {
      const described = describeProjectError(error, "restore_version");
      if (described.notFound) removeVersion(version.id);
      setNotice({ tone: "danger", title: "The version was not restored", text: described.message });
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
      setNotice({ tone: "success", title: "Version deleted", text: `"${version.name}" was deleted. The history is unchanged.` });
    } catch (error) {
      const described = describeProjectError(error, "delete_version");
      if (described.notFound) removeVersion(version.id);
      setNotice({ tone: "danger", title: "The version was not deleted", text: described.message });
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
      setNotice({ tone: "danger", title: "More versions could not be loaded", text: describeProjectError(error, "versions").message });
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
            <p className="text-xs text-fg-subtle">Name the current state to come back to it later.</p>
          </div>
        </CardHeader>
        <CardBody className="flex flex-col gap-4">
          {readOnly ? (
            <p className="text-sm text-fg-muted">Restore the project from the trash to save or restore versions.</p>
          ) : (
            <form noValidate aria-label="New version" onSubmit={handleCreate} className="flex flex-col gap-3 sm:flex-row sm:items-start">
              <FormField id="version-name" label="Version name" required error={nameError} className="flex-1">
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
                <ActionIcon name="bookmark" size={18} />
                {creating ? "Saving…" : "Save version"}
              </Button>
            </form>
          )}
          <Notice notice={notice} />

          {state.status === "loading" ? (
            <div role="status" aria-live="polite" className="flex flex-col gap-2">
              <span className="sr-only">Loading the versions…</span>
              <Skeleton className="h-14" />
            </div>
          ) : state.status === "error" ? (
            <div className="flex flex-col items-start gap-3">
              <Alert tone="danger" title="The versions could not be loaded">
                {state.message}
              </Alert>
              <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
                Try again
              </Button>
            </div>
          ) : state.items.length === 0 ? (
            <p className="text-sm text-fg-muted">No saved versions yet.</p>
          ) : (
            <>
              <ul aria-label="Saved versions, newest first" className="flex flex-col divide-y divide-line rounded-md border border-line">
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
                          aria-label={`Restore version ${version.name}`}
                          aria-disabled={pendingId === version.id || undefined}
                          onClick={() => void restore(version)}
                        >
                          <ActionIcon name="restore" size={18} />
                          {pendingId === version.id ? "Working…" : "Restore"}
                        </Button>
                        <ConfirmAction
                          label="Delete"
                          ariaLabel={`Delete version ${version.name}`}
                          question={`Delete the version "${version.name}"? The history is kept.`}
                          confirmLabel="Delete version"
                          pendingLabel="Deleting…"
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
                  {loadingMore ? "Loading…" : "Load more versions"}
                </Button>
              )}
            </>
          )}
        </CardBody>
      </Card>
    </section>
  );
}

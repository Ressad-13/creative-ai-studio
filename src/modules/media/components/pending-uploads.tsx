"use client";

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { isApiError } from "@/services/api/client";
import { percent } from "@/services/media/chunking";
import { extensionOf } from "@/services/media/content-types";
import { describeMediaError, isAbortError } from "@/services/media/errors";
import type { MediaApi } from "@/services/media/media-api";
import { checkResumeFile, type HashFn } from "@/services/media/resume";
import type { Media } from "@/types/media";
import { formatBytes, formatDate } from "../format";
import { resumeMismatchMessage } from "../resume-messages";

interface PendingUploadsProps {
  api: MediaApi;
  items: Media[];
  status: "loading" | "ready" | "error";
  complete: boolean;
  error: unknown;
  onReload: () => void;
  /** The picked file matches the media: continue the upload with it. */
  onResume: (media: Media, file: File, checksum: string) => void;
  onDiscarded: (id: string) => void;
  /** Injected in tests; SHA-256 of the browser by default. */
  hash?: HashFn;
}

/**
 * Unfinished uploads of earlier page loads (MED-016): each one can be resumed
 * by picking the same file again (checked by name, size and SHA-256) or
 * discarded (DELETE, which also removes the received part on the server).
 */
export function PendingUploads({ api, items, status, complete, error, onReload, onResume, onDiscarded, hash }: PendingUploadsProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  if (status === "error") {
    return (
      <Alert tone="warning" title="Les envois inachevés n'ont pas pu être vérifiés.">
        <p>{describeMediaError(error).message}</p>
        <Button className="mt-3" variant="secondary" onClick={onReload}>
          <Icon name="retry" size={16} />
          Vérifier à nouveau
        </Button>
      </Alert>
    );
  }
  if (items.length === 0) return null;

  return (
    <section aria-labelledby="pending-heading" className="flex flex-col gap-3 rounded-lg border border-warning/30 bg-warning/5 px-3 py-4 sm:px-4">
      <div className="flex flex-col gap-1">
        <h3 id="pending-heading" ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-fg outline-none">
          Envois inachevés ({items.length})
        </h3>
        <p className="text-xs text-fg-muted">
          Ces envois se sont arrêtés avant la fin, par exemple quand la page a été rechargée ou fermée. Le serveur a gardé la partie
          reçue : choisis à nouveau le même fichier pour continuer, ou abandonne l&apos;envoi.
          {complete ? "" : " Seuls tes fichiers les plus récents ont été vérifiés."}
        </p>
      </div>
      <ul aria-label="Envois inachevés" className="flex flex-col gap-2">
        {items.map((media) => (
          <PendingRow
            key={media.id}
            api={api}
            media={media}
            hash={hash}
            onResume={onResume}
            onDiscarded={(id) => {
              onDiscarded(id);
              // The row is gone: keep the focus in the section (or the upload heading when it closes).
              requestAnimationFrame(() => {
                (headingRef.current?.isConnected ? headingRef.current : document.getElementById("upload-heading"))?.focus();
              });
            }}
          />
        ))}
      </ul>
    </section>
  );
}

type RowState =
  | { kind: "idle" }
  | { kind: "checking"; checked: number }
  | { kind: "mismatch"; message: string }
  | { kind: "confirm_discard" }
  | { kind: "discarding" }
  | { kind: "error"; message: string };

function PendingRow({
  api,
  media,
  hash,
  onResume,
  onDiscarded,
}: {
  api: MediaApi;
  media: Media;
  hash?: HashFn;
  onResume: PendingUploadsProps["onResume"];
  onDiscarded: (id: string) => void;
}) {
  const [state, setState] = useState<RowState>({ kind: "idle" });
  const controller = useRef<AbortController | null>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const discardRef = useRef<HTMLButtonElement>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const previous = useRef<RowState["kind"]>("idle");
  const labelId = `pending-${media.id}`;
  const received = percent(media.received_bytes, media.size_bytes);
  const extension = extensionOf(media.filename);
  const accept = [media.content_type, extension ? `.${extension}` : ""].filter(Boolean).join(",");

  useEffect(() => () => controller.current?.abort(), []);

  // Focus: the safe choice when asking, back to Discard when the question closes.
  useEffect(() => {
    if (state.kind === "confirm_discard") keepRef.current?.focus();
    else if (previous.current === "confirm_discard" && state.kind === "idle") discardRef.current?.focus();
    previous.current = state.kind;
  }, [state.kind]);

  async function check(file: File) {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setState({ kind: "checking", checked: 0 });
    try {
      const result = await checkResumeFile(file, media, {
        signal: current.signal,
        hash,
        onProgress: (bytes) => !current.signal.aborted && setState({ kind: "checking", checked: bytes }),
      });
      if (current.signal.aborted) return;
      if (!result.ok) {
        setState({ kind: "mismatch", message: resumeMismatchMessage(result) });
        return;
      }
      setState({ kind: "idle" });
      onResume(media, file, result.checksum);
    } catch (cause) {
      if (current.signal.aborted || isAbortError(cause)) return;
      setState({ kind: "error", message: "Le fichier n'a pas pu être lu. Choisis-le à nouveau." });
    }
  }

  async function discard() {
    setState({ kind: "discarding" });
    try {
      await api.remove(media.id, media.version);
      onDiscarded(media.id);
    } catch (cause) {
      if (isApiError(cause) && cause.status === 404) {
        onDiscarded(media.id); // Already gone.
        return;
      }
      setState({ kind: "error", message: describeMediaError(cause).message });
      requestAnimationFrame(() => messageRef.current?.focus());
    }
  }

  const busy = state.kind === "checking" || state.kind === "discarding";

  return (
    <li aria-labelledby={labelId} className="flex flex-col gap-2 rounded-md border border-line bg-surface px-3 py-3" data-media-id={media.id}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <p id={labelId} className="truncate text-sm font-medium text-fg" title={media.filename}>
            {media.filename}
          </p>
          <p className="text-xs text-fg-muted">
            {formatBytes(media.received_bytes)} sur {formatBytes(media.size_bytes)} reçus ({received} %) · commencé le{" "}
            {formatDate(media.created_at)}
          </p>
        </div>
        {state.kind === "confirm_discard" || state.kind === "discarding" ? (
          <div role="group" aria-label={`Abandonner ${media.filename} ?`} className="flex flex-wrap items-center gap-2">
            <p className="w-full text-xs text-fg sm:w-auto">Abandonner cet envoi et la partie déjà reçue ?</p>
            <Button
              variant="danger"
              aria-disabled={state.kind === "discarding" || undefined}
              onClick={() => state.kind !== "discarding" && void discard()}
            >
              {state.kind === "discarding" ? "Abandon…" : "Abandonner l'envoi"}
            </Button>
            <Button ref={keepRef} variant="secondary" onClick={() => state.kind !== "discarding" && setState({ kind: "idle" })}>
              Garder
            </Button>
          </div>
        ) : (
          <div className="flex shrink-0 flex-wrap gap-2">
            <label
              className={buttonClasses(
                { variant: "primary" },
                busy
                  ? "pointer-events-none cursor-progress opacity-70"
                  : "cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--focus-ring)]",
              )}
            >
              <Icon name="play" size={18} />
              Reprendre
              <input
                type="file"
                accept={accept}
                className="sr-only"
                aria-label={`Reprendre l'envoi de ${media.filename} : choisis le même fichier`}
                disabled={busy}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = ""; // The same file can be picked again.
                  if (file) void check(file);
                }}
              />
            </label>
            <Button
              ref={discardRef}
              variant="ghost"
              aria-label={`Abandonner l'envoi de ${media.filename}`}
              disabled={busy}
              onClick={() => setState({ kind: "confirm_discard" })}
            >
              <Icon name="trash" size={18} />
              Abandonner
            </Button>
          </div>
        )}
      </div>
      <div
        role="progressbar"
        aria-labelledby={labelId}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={received}
        aria-valuetext={`${received} % reçus avant l'arrêt de l'envoi`}
        className="h-1.5 overflow-hidden rounded-full bg-surface-raised"
      >
        <div className="h-full rounded-full bg-warning" style={{ width: `${received}%` }} />
      </div>
      {state.kind === "checking" ? (
        <p role="status" className="text-xs text-fg-muted">
          Vérification qu&apos;il s&apos;agit du même fichier… {percent(state.checked, media.size_bytes)} %
        </p>
      ) : state.kind === "mismatch" || state.kind === "error" ? (
        <p ref={messageRef} tabIndex={-1} role="alert" className="text-xs text-danger outline-none">
          {state.message}
        </p>
      ) : null}
    </li>
  );
}

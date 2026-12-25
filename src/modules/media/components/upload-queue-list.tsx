"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pill, type PillTone } from "@/components/ui/pill";
import { percent } from "@/services/media/chunking";
import type { UploadPhase, UploadSnapshot } from "@/services/media/upload";
import type { QueueItem } from "@/services/media/upload-queue";
import { formatBytes } from "../format";
import { uploadPhaseLabels } from "../status";

const phaseTones: Record<UploadPhase, PillTone> = {
  queued: "neutral",
  hashing: "info",
  creating: "info",
  uploading: "info",
  paused: "warning",
  retrying: "warning",
  completing: "info",
  processing: "info",
  done: "success",
  failed: "danger",
  cancelled: "neutral",
};

/** Progress shown by the bar: checksum while hashing, bytes sent afterwards. */
export function progressOf(snapshot: UploadSnapshot): number {
  if (snapshot.phase === "hashing") return percent(snapshot.hashedBytes, snapshot.size);
  if (snapshot.phase === "done" || snapshot.phase === "processing") return 100;
  return percent(snapshot.sentBytes, snapshot.size);
}

function statusText(snapshot: UploadSnapshot): string {
  const label = uploadPhaseLabels[snapshot.phase];
  switch (snapshot.phase) {
    case "hashing":
    case "uploading":
    case "paused":
      return `${label}, ${progressOf(snapshot)}%`;
    case "retrying":
      return `${label} (attempt ${snapshot.retryAttempt})`;
    case "done":
      return snapshot.processingTimedOut
        ? "Envoyé ; la miniature est encore en création sur le serveur"
        : snapshot.media?.thumbnail_available
          ? "Envoyé avec miniature"
          : snapshot.media?.preview.status === "unavailable"
            ? "Envoyé ; pas d'aperçu pour ce format, l'original est conservé"
            : "Envoyé";
    default:
      return label;
  }
}

/**
 * Announces upload milestones to screen readers (polite live region): phase
 * changes and every 25 % of progress, not every progress event.
 */
function useAnnouncements(items: readonly QueueItem[]): string {
  const seen = useRef(new Map<string, string>());
  const [message, setMessage] = useState("");
  useEffect(() => {
    const changes: string[] = [];
    for (const { id, snapshot } of items) {
      const step = Math.floor(progressOf(snapshot) / 25) * 25;
      const key = `${snapshot.phase}:${["hashing", "uploading"].includes(snapshot.phase) ? step : ""}`;
      if (seen.current.get(id) === key) continue;
      seen.current.set(id, key);
      changes.push(`${snapshot.filename}: ${statusText(snapshot)}.`);
    }
    // Announcing is a reaction to external store changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (changes.length > 0) setMessage(changes.join(" "));
  }, [items]);
  return message;
}

interface UploadQueueListProps {
  items: readonly QueueItem[];
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onClearFinished: () => void;
}

export function UploadQueueList({ items, onPause, onResume, onCancel, onClearFinished }: UploadQueueListProps) {
  const announcement = useAnnouncements(items);
  const hasFinished = items.some((item) => ["done", "failed", "cancelled"].includes(item.snapshot.phase));

  return (
    <>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="upload-announcer">
        {announcement}
      </div>
      {items.length > 0 ? (
        <div className="flex flex-col gap-2">
          <ul aria-label="Envois" className="flex flex-col gap-2">
            {items.map((item) => (
              <UploadRow key={item.id} item={item} onPause={onPause} onResume={onResume} onCancel={onCancel} />
            ))}
          </ul>
          {hasFinished ? (
            <Button variant="ghost" className="self-end" onClick={onClearFinished}>
              Effacer les envois terminés
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function UploadRow({
  item,
  onPause,
  onResume,
  onCancel,
}: { item: QueueItem } & Pick<UploadQueueListProps, "onPause" | "onResume" | "onCancel">) {
  const { snapshot, upload } = item;
  const value = progressOf(snapshot);
  const labelId = `${item.id}-name`;
  const showBar = !["failed", "cancelled"].includes(snapshot.phase);

  return (
    <li
      aria-labelledby={labelId}
      className="flex flex-col gap-2 rounded-lg border border-line bg-surface px-3 py-3 sm:px-4"
      data-phase={snapshot.phase}
    >
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p id={labelId} className="truncate text-sm font-medium text-fg" title={snapshot.filename}>
            {snapshot.filename}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
            <Pill tone={phaseTones[snapshot.phase]} pulse={["uploading", "hashing", "processing", "completing"].includes(snapshot.phase)}>
              {uploadPhaseLabels[snapshot.phase]}
            </Pill>
            <span>
              {["uploading", "paused", "retrying"].includes(snapshot.phase)
                ? `${formatBytes(snapshot.sentBytes)} of ${formatBytes(snapshot.size)}`
                : formatBytes(snapshot.size)}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 gap-1">
          {upload.canPause ? (
            <Button variant="secondary" size="icon" aria-label={`Mettre en pause l'envoi de ${snapshot.filename}`} onClick={() => onPause(item.id)}>
              <Icon name="pause" size={18} />
            </Button>
          ) : null}
          {upload.canResume ? (
            <Button
              variant="secondary"
              size="icon"
              aria-label={`${snapshot.phase === "paused" ? "Reprendre" : "Relancer"} l'envoi de ${snapshot.filename}`}
              onClick={() => onResume(item.id)}
            >
              <Icon name={snapshot.phase === "paused" ? "play" : "retry"} size={18} />
            </Button>
          ) : null}
          {upload.canCancel ? (
            <Button variant="ghost" size="icon" aria-label={`Annuler l'envoi de ${snapshot.filename}`} onClick={() => onCancel(item.id)}>
              <Icon name="close" size={18} />
            </Button>
          ) : null}
        </div>
      </div>
      {showBar ? (
        <div
          role="progressbar"
          aria-labelledby={labelId}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={value}
          aria-valuetext={statusText(snapshot)}
          className="h-1.5 overflow-hidden rounded-full bg-surface-raised"
        >
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-300 ease-out"
            style={{ width: `${value}%` }}
          />
        </div>
      ) : null}
      {snapshot.error && snapshot.phase !== "retrying" ? (
        <p className="text-xs text-danger" role={snapshot.phase === "failed" ? "alert" : undefined}>
          {snapshot.error.message}
        </p>
      ) : snapshot.phase === "retrying" && snapshot.error ? (
        <p className="text-xs text-warning">{snapshot.error.message} Nouvel essai automatique.</p>
      ) : snapshot.phase === "done" ? (
        <p className="text-xs text-fg-muted">{statusText(snapshot)}.</p>
      ) : null}
    </li>
  );
}

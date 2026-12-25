"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { isApiError } from "@/services/api/client";
import { sortSessions, type ActiveSession } from "@/services/auth/account-settings";
import type { SessionManager } from "@/services/auth/session-manager";
import { describeAccountError } from "../error-messages";
import { describeRevoked, formatDate, formatRelativeTime } from "../settings-format";
import { SettingsSection } from "./settings-section";

type ListState = { status: "loading" } | { status: "ready"; items: ActiveSession[] } | { status: "error"; message: string };
type Feedback = { tone: "success" | "danger"; title: string; message?: string } | null;

/** Signed-in devices: list, sign out one, sign out everywhere else, sign out here. */
export function SessionsSection({ manager }: { manager: SessionManager }) {
  const [list, setList] = useState<ListState>({ status: "loading" });
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const load = useCallback(async () => {
    try {
      const items = await manager.listSessions();
      setList({ status: "ready", items: sortSessions(items) });
    } catch (error) {
      setList({ status: "error", message: describeAccountError(error, "sessions").message });
    }
  }, [manager]);

  useEffect(() => {
    // Loads the list once the section is shown (state is set after the request).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function revoke(session: ActiveSession) {
    if (busy) return;
    setBusy(session.id);
    setFeedback(null);
    if (session.current) {
      // Always succeeds locally, even when the server cannot be reached.
      await manager.signOut();
      return;
    }
    try {
      await manager.revokeSession(session);
      setFeedback({ tone: "success", title: `${session.device_label} a été déconnecté.` });
    } catch (error) {
      const described = describeAccountError(error, "sessions");
      setFeedback({ tone: "danger", title: "La session n'a pas été déconnectée", message: described.message });
      if (!(isApiError(error) && error.code === "session_not_found")) return;
    } finally {
      setBusy(null);
    }
    await load();
  }

  async function revokeOthers() {
    if (busy) return;
    setBusy("others");
    setFeedback(null);
    try {
      const count = await manager.signOutOtherSessions();
      setFeedback({ tone: "success", title: describeRevoked(count) });
      await load();
    } catch (error) {
      setFeedback({
        tone: "danger",
        title: "Les autres sessions n'ont pas été déconnectées",
        message: describeAccountError(error, "sessions").message,
      });
    } finally {
      setBusy(null);
    }
  }

  const others = list.status === "ready" ? list.items.filter((item) => !item.current).length : 0;

  return (
    <SettingsSection
      id="sessions-title"
      title="Sessions"
      description="Les appareils et navigateurs connectés à ton compte. Déconnecte ceux que tu ne reconnais pas, puis change ton mot de passe."
    >
      {feedback && (
        <Alert tone={feedback.tone} title={feedback.title}>
          {feedback.message}
        </Alert>
      )}
      {list.status === "loading" ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-2">
          <span className="sr-only">Chargement de tes sessions…</span>
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : list.status === "error" ? (
        <div className="flex flex-col gap-3">
          <Alert tone="danger" title="Tes sessions n'ont pas pu être chargées">
            {list.message}
          </Alert>
          <Button variant="secondary" className="self-start" onClick={() => void load()}>
            Réessayer
          </Button>
        </div>
      ) : (
        <ul aria-label="Appareils connectés" className="flex flex-col divide-y divide-line rounded-md border border-line">
          {list.items.map((session) => (
            <li key={session.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-col gap-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
                  <span className="break-words">{session.device_label}</span>
                  {session.current && <Pill tone="info">Cet appareil</Pill>}
                </p>
                <p className="text-xs text-fg-subtle">
                  Connecté le {formatDate(session.created_at)} · Dernière activité{" "}
                  <time dateTime={session.last_used_at} title={formatDate(session.last_used_at)}>
                    {formatRelativeTime(session.last_used_at)}
                  </time>
                </p>
              </div>
              <Button
                variant={session.current ? "secondary" : "dangerOutline"}
                size="md"
                className="self-start sm:self-center"
                aria-disabled={busy !== null || undefined}
                aria-label={session.current ? "Se déconnecter de cet appareil" : `Déconnecter ${session.device_label}`}
                onClick={() => void revoke(session)}
              >
                {busy === session.id ? "Déconnexion…" : "Se déconnecter"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {list.status === "ready" && others > 0 && (
        <Button
          variant="dangerOutline"
          className="self-start"
          aria-disabled={busy !== null || undefined}
          onClick={() => void revokeOthers()}
        >
          {busy === "others" ? "Déconnexion…" : "Déconnecter partout ailleurs"}
        </Button>
      )}
    </SettingsSection>
  );
}

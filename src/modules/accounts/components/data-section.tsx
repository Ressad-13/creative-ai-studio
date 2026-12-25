"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { exportFileName } from "@/services/auth/account-settings";
import type { SessionManager } from "@/services/auth/session-manager";
import { describeAccountError } from "../error-messages";
import { SettingsSection } from "./settings-section";

/** Data protection: download a JSON copy of the account's data. */
export function DataSection({ manager }: { manager: SessionManager }) {
  const [state, setState] = useState<"idle" | "pending" | { done: string } | { error: string }>("idle");

  async function download() {
    if (state === "pending") return;
    setState("pending");
    try {
      const data = await manager.exportData();
      const name = exportFileName(data.exported_at);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      // Revoked later: Safari needs the URL while it starts the download.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setState({ done: name });
    } catch (error) {
      setState({ error: describeAccountError(error, "export").message });
    }
  }

  return (
    <SettingsSection
      id="data-title"
      title="Tes données"
      description="Télécharge une copie des données de ton compte : profil, sessions, projets, infos des médias et demandes de génération, dans un fichier JSON. Les fichiers eux-mêmes se téléchargent depuis ta bibliothèque."
    >
      {typeof state === "object" &&
        ("done" in state ? (
          <Alert tone="success" title="Tes données sont prêtes.">
            Le fichier {state.done} a été téléchargé.
          </Alert>
        ) : (
          <Alert tone="danger" title="L'export a échoué">
            {state.error}
          </Alert>
        ))}
      <Button variant="secondary" className="self-start" aria-disabled={state === "pending" || undefined} onClick={download}>
        {state === "pending" ? "Préparation…" : "Télécharger mes données"}
      </Button>
    </SettingsSection>
  );
}

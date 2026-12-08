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
      title="Your data"
      description="Download a copy of your account data: profile, sessions, projects, media details and generation requests, as a JSON file. Media files themselves are downloaded from your library."
    >
      {typeof state === "object" &&
        ("done" in state ? (
          <Alert tone="success" title="Your data is ready.">
            The file {state.done} has been downloaded.
          </Alert>
        ) : (
          <Alert tone="danger" title="The export failed">
            {state.error}
          </Alert>
        ))}
      <Button variant="secondary" className="self-start" aria-disabled={state === "pending" || undefined} onClick={download}>
        {state === "pending" ? "Preparing…" : "Download my data"}
      </Button>
    </SettingsSection>
  );
}

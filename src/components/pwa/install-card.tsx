"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useHydrated } from "@/hooks/use-hydrated";
import { isIosDevice } from "@/lib/pwa";

const DISMISS_KEY = "cas.install-card-dismissed";

/** The `beforeinstallprompt` event of Chromium browsers (not in the DOM typings). */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
}

/**
 * Explains how to install the app on the home screen: Safari on iPhone has no
 * install button (Share › Add to Home Screen), Chromium browsers get a real
 * Install button. Hidden once installed or dismissed.
 */
export function InstallCard() {
  const hydrated = useHydrated();
  const [dismissed, setDismissed] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as InstallPromptEvent);
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  // Browser-only checks, after hydration so the server HTML matches.
  const hidden =
    !hydrated || dismissed || installed || isStandalone() || window.localStorage.getItem(DISMISS_KEY) === "1";
  const ios = hydrated && isIosDevice(navigator.userAgent, navigator.maxTouchPoints);
  const mode = hidden ? "hidden" : ios ? "ios" : promptEvent ? "prompt" : "hidden";

  if (mode === "hidden") return null;

  const dismiss = () => {
    window.localStorage.setItem(DISMISS_KEY, "1");
    setDismissed(true);
  };

  const install = async () => {
    if (!promptEvent) return;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    setPromptEvent(null);
    if (outcome === "accepted") setInstalled(true);
  };

  return (
    <section
      aria-labelledby="install-title"
      data-testid="install-card"
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface px-4 py-3 text-sm shadow-panel sm:flex-row sm:items-center"
    >
      <Icon name="download" className="hidden shrink-0 text-accent-fg sm:block" />
      <div className="flex-1">
        <h2 id="install-title" className="font-medium text-fg">
          Installer Creative AI Studio
        </h2>
        {mode === "ios" ? (
          <p className="text-fg-muted">
            Dans Safari, touche <span className="font-medium text-fg">Partager</span>, puis{" "}
            <span className="font-medium text-fg">Sur l&apos;écran d&apos;accueil</span> : l&apos;app s&apos;ouvre en plein écran, comme une app
            native.
          </p>
        ) : (
          <p className="text-fg-muted">Ajoute l&apos;app sur ton appareil : elle s&apos;ouvre dans sa propre fenêtre, sans les barres du navigateur.</p>
        )}
      </div>
      <div className="flex gap-2">
        {mode === "prompt" && (
          <Button onClick={install}>
            <Icon name="download" size={18} />
            Installer
          </Button>
        )}
        <Button variant="ghost" onClick={dismiss}>
          Plus tard
        </Button>
      </div>
    </section>
  );
}

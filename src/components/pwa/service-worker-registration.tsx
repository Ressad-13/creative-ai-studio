"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { Spinner } from "@/components/ui/spinner";
import { startLocalRuntime, subscribeLocalRuntime, type LocalRuntimeState } from "@/lib/local-runtime/bridge";

const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const LOCAL_RUNTIME = process.env.NEXT_PUBLIC_LOCAL_RUNTIME === "1";

/**
 * Registers public/sw.js (offline pages and cached build assets) in
 * production builds only: in development it would serve stale bundles.
 * On the GitHub Pages build it also starts the on-device backend.
 */
export function ServiceWorkerRegistration() {
  const [runtime, setRuntime] = useState<{ state: LocalRuntimeState; message?: string } | null>(null);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const query = LOCAL_RUNTIME ? "?local=1&static=1" : "";
    const wasControlled = navigator.serviceWorker.controller !== null;
    navigator.serviceWorker.register(`${BASE_PATH}/sw.js${query}`, { scope: `${BASE_PATH}/` }).catch(() => {
      // Not fatal online: the app works the same without it (except the on-device engine).
    });
    if (!LOCAL_RUNTIME) return;
    const unsubscribe = subscribeLocalRuntime((state, message) => setRuntime({ state, message }));
    startLocalRuntime(BASE_PATH);
    // First visit: the API requests of this page went out before the service
    // worker existed. Reload once it controls the page.
    const onControllerChange = () => {
      if (!wasControlled) window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    return () => {
      unsubscribe();
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  if (!runtime || runtime.state === "ready") return null;
  return (
    <div
      role="status"
      data-testid="local-runtime-status"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-md items-center gap-3 rounded-lg border border-line bg-surface-raised px-4 py-3 text-sm text-fg shadow-raised"
    >
      {runtime.state === "loading" ? (
        <>
          <Spinner />
          <span>Démarrage du moteur de l&apos;app… Le premier lancement le télécharge une fois (environ 20 Mo).</span>
        </>
      ) : runtime.state === "busy-elsewhere" ? (
        <>
          <Icon name="info" className="shrink-0 text-info" />
          <span>Creative AI Studio est ouvert dans un autre onglet ou une autre fenêtre : ferme-le pour l&apos;utiliser ici.</span>
        </>
      ) : (
        <>
          <Icon name="alert" className="shrink-0 text-danger" />
          <span>Le moteur de l&apos;app n&apos;a pas pu démarrer{runtime.message ? `: ${runtime.message}` : "."}</span>
        </>
      )}
    </div>
  );
}

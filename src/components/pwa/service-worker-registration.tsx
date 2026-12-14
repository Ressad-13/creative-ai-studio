"use client";

import { useEffect } from "react";

/**
 * Registers public/sw.js (offline pages and cached build assets) in
 * production builds only: in development it would serve stale bundles.
 */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Not fatal: the app works the same online without it.
    });
  }, []);
  return null;
}

"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import "./globals.css";

/** Last-resort boundary for failures in the root layout. Must render its own document. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest = error instanceof Error && "digest" in error ? String(error.digest) : undefined;

  return (
    <html lang="fr" data-theme="dark">
      <body className="min-h-dvh">
        <title>Erreur · Creative AI Studio</title>
        <ErrorState digest={digest} onRetry={retry} />
      </body>
    </html>
  );
}

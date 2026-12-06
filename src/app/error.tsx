"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/feedback/error-state";

/** Route-level error boundary. Renders inside the app shell so navigation stays usable. */
export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    // Replace with a reporting service once one is configured.
    console.error(error);
  }, [error]);

  const digest = error instanceof Error && "digest" in error ? String(error.digest) : undefined;

  return <ErrorState digest={digest} onRetry={retry} />;
}

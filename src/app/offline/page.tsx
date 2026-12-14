import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page-header";
import { Icon } from "@/components/ui/icon";
import { RetryButton } from "./retry-button";

export const metadata: Metadata = { title: "Offline" };

/** Shown by the service worker (public/sw.js) when a page cannot be loaded without a connection. */
export default function OfflinePage() {
  return (
    <PageContainer>
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
        <Icon name="alert" size={32} className="text-warning" />
        <h1 className="text-2xl font-semibold text-fg">You are offline</h1>
        <p className="text-sm text-fg-muted">
          This page needs a connection. Your projects and media are stored on the server: nothing is lost. Check your
          connection, then try again.
        </p>
        <RetryButton />
      </div>
    </PageContainer>
  );
}

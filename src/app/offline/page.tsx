import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page-header";
import { Icon } from "@/components/ui/icon";
import { RetryButton } from "./retry-button";

export const metadata: Metadata = { title: "Hors ligne" };

/** Shown by the service worker (public/sw.js) when a page cannot be loaded without a connection. */
export default function OfflinePage() {
  return (
    <PageContainer>
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
        <Icon name="alert" size={32} className="text-warning" />
        <h1 className="text-2xl font-semibold text-fg">Tu es hors ligne</h1>
        <p className="text-sm text-fg-muted">
          Cette page a besoin d&apos;une connexion. Tes projets et tes médias sont sur le serveur : rien n&apos;est perdu. Vérifie ta connexion, puis réessaie.
        </p>
        <RetryButton />
      </div>
    </PageContainer>
  );
}

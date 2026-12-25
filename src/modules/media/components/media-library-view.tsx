"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { LibraryTabs } from "@/components/layout/library-tabs";
import { PageContainer, PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { describeAccountError } from "@/modules/accounts/error-messages";
import { signInWithReturn } from "@/modules/accounts/routes";
import { MediaLibrary } from "./media-library";

export const MEDIA_LIBRARY_PATH = "/media-library";

/** /media-library: needs a session; signed-out visitors are sent to the sign-in page. */
export function MediaLibraryView() {
  const session = useSession();
  const router = useRouter();
  const signedOut = session.status === "signed_out" && !session.restoreError;

  useEffect(() => {
    if (signedOut) router.replace(signInWithReturn(MEDIA_LIBRARY_PATH));
  }, [signedOut, router]);

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Gérer"
        title="Bibliothèque"
        description="Importe tes photos, vidéos et sons, puis retrouve-les, télécharge-les ou supprime-les."
      />
      <LibraryTabs current="files" />
      {session.status === "signed_in" && session.manager && session.account ? (
        <MediaLibrary manager={session.manager} />
      ) : session.status === "signed_out" && session.restoreError && session.manager ? (
        <Alert tone="warning" title="Impossible de vérifier ta session.">
          <p>{describeAccountError(session.restoreError, "sign_in").message}</p>
          <Button className="mt-3" variant="secondary" onClick={() => void session.manager?.restore()}>
            Réessayer
          </Button>
        </Alert>
      ) : (
        <div role="status" aria-live="polite" className="flex flex-col gap-4">
          <span className="sr-only">{signedOut ? "Redirection vers la connexion…" : "Vérification de ta session…"}</span>
          <Skeleton className="h-36" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, index) => (
              <Skeleton key={index} className="aspect-square" />
            ))}
          </div>
        </div>
      )}
    </PageContainer>
  );
}

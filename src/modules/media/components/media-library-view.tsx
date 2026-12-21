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
        eyebrow="Manage"
        title="Media Library"
        description="Upload photos, videos and audio, then find, download or delete them."
      />
      <LibraryTabs current="files" />
      {session.status === "signed_in" && session.manager && session.account ? (
        <MediaLibrary manager={session.manager} />
      ) : session.status === "signed_out" && session.restoreError && session.manager ? (
        <Alert tone="warning" title="We could not check your session.">
          <p>{describeAccountError(session.restoreError, "sign_in").message}</p>
          <Button className="mt-3" variant="secondary" onClick={() => void session.manager?.restore()}>
            Try again
          </Button>
        </Alert>
      ) : (
        <div role="status" aria-live="polite" className="flex flex-col gap-4">
          <span className="sr-only">{signedOut ? "Redirecting to sign-in…" : "Checking your session…"}</span>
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

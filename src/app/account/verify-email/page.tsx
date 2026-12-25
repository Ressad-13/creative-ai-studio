import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/feedback/page-skeleton";
import { VerifyEmailView } from "@/modules/accounts/components/verify-email-view";

export const metadata: Metadata = { title: "Vérifie ton adresse e-mail", referrer: "no-referrer" };

/** The ?token= parameter is read inside <Suspense> (request-time data). */
export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <VerifyEmailView />
    </Suspense>
  );
}

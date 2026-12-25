import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/feedback/page-skeleton";
import { ResetPasswordView } from "@/modules/accounts/components/reset-password-view";

export const metadata: Metadata = { title: "Réinitialiser ton mot de passe", referrer: "no-referrer" };

/** The ?token= parameter is read inside <Suspense> (request-time data). */
export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ResetPasswordView />
    </Suspense>
  );
}

"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useSession } from "@/hooks/use-session";
import { useAccountForm } from "../use-account-form";
import { AuthLayout, textLinkClasses } from "./auth-layout";
import { accountRoutes } from "../routes";

const noFields = [] as const;

/**
 * /verify-email?token=…: the token is only sent when the user confirms, so
 * that link scanners and prefetching cannot consume it.
 */
export function VerifyEmailView() {
  const token = useSearchParams().get("token");
  const session = useSession();
  const form = useAccountForm({ formId: "verify-email", fields: noFields, context: "verify_email" });
  const [verified, setVerified] = useState(false);

  async function verify() {
    if (!token) return;
    const ok = await form.submit(() => session.requireManager().verifyEmail(token));
    if (ok) setVerified(true);
  }

  const accountLink = (
    <Link href={session.status === "signed_in" ? accountRoutes.settings : accountRoutes.signIn} className={textLinkClasses}>
      {session.status === "signed_in" ? "Go to your account" : "Sign in"}
    </Link>
  );

  return (
    <AuthLayout title="Verify your email address">
      {!token ? (
        <div className="flex flex-col gap-4">
          <Alert tone="warning" title="This page needs the link from your email.">
            Open the verification link we sent you. You can request a new one from your account page.
          </Alert>
          {accountLink}
        </div>
      ) : verified ? (
        <div className="flex flex-col gap-4">
          <Alert tone="success" title="Your email address is verified.">
            Thank you. Your account is now fully set up.
          </Alert>
          {accountLink}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {form.formError && (
            <Alert id={form.alertId} tone="danger" title="Verification failed">
              {form.formError}
            </Alert>
          )}
          <p className="text-sm text-fg-muted">Confirm that this email address belongs to you.</p>
          <Button onClick={verify} aria-disabled={form.pending || undefined}>
            {form.pending ? "Verifying…" : "Verify my email address"}
          </Button>
          {form.errorCode === "invalid_token" && accountLink}
        </div>
      )}
    </AuthLayout>
  );
}

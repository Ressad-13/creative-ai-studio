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
      {session.status === "signed_in" ? "Aller à ton compte" : "Se connecter"}
    </Link>
  );

  return (
    <AuthLayout title="Vérifie ton adresse e-mail">
      {!token ? (
        <div className="flex flex-col gap-4">
          <Alert tone="warning" title="Cette page a besoin du lien reçu par e-mail.">
            Ouvre le lien de vérification que nous t&apos;avons envoyé. Tu peux en demander un nouveau depuis la page de ton compte.
          </Alert>
          {accountLink}
        </div>
      ) : verified ? (
        <div className="flex flex-col gap-4">
          <Alert tone="success" title="Ton adresse e-mail est vérifiée.">
            Merci. Ton compte est maintenant entièrement configuré.
          </Alert>
          {accountLink}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {form.formError && (
            <Alert id={form.alertId} tone="danger" title="La vérification a échoué">
              {form.formError}
            </Alert>
          )}
          <p className="text-sm text-fg-muted">Confirme que cette adresse e-mail t&apos;appartient.</p>
          <Button onClick={verify} aria-disabled={form.pending || undefined}>
            {form.pending ? "Vérification…" : "Vérifier mon adresse e-mail"}
          </Button>
          {form.errorCode === "invalid_token" && accountLink}
        </div>
      )}
    </AuthLayout>
  );
}

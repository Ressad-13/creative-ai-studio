"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { useSession } from "@/hooks/use-session";
import { useAccountForm, useClearOnHide } from "../use-account-form";
import {
  collectErrors,
  passwordPolicyHint,
  validateEmail,
  validateNewPassword,
  validatePasswordConfirmation,
} from "../validation";
import { AuthLayout, textLinkClasses } from "./auth-layout";
import { accountRoutes } from "../routes";

/** /reset-password: request a link, or, with ?token=, choose a new password. */
export function ResetPasswordView() {
  const token = useSearchParams().get("token");
  return token ? <ConfirmReset key={token} token={token} /> : <RequestReset />;
}

const requestFields = ["email"] as const;

function RequestReset() {
  const session = useSession();
  const form = useAccountForm({ formId: "reset-request", fields: requestFields, context: "reset_request" });
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.validate(collectErrors([["email", validateEmail(email)]]))) return;
    const address = email.trim();
    const ok = await form.submit(() => session.requireManager().requestPasswordReset(address));
    if (ok) setSentTo(address);
  }

  return (
    <AuthLayout
      title="Réinitialiser ton mot de passe"
      description="Saisis l'adresse e-mail de ton compte. Nous t'enverrons un lien pour choisir un nouveau mot de passe."
      footer={
        <Link href={accountRoutes.signIn} className={textLinkClasses}>
          Retour à la connexion
        </Link>
      }
    >
      {sentTo ? (
        <div className="flex flex-col gap-4">
          <Alert tone="success" title="Regarde ta boîte mail">
            Si un compte existe pour {sentTo}, nous lui avons envoyé un lien pour changer le mot de passe. Le lien expire au bout
            d&apos;un moment ; demandes-en un nouveau si besoin.
          </Alert>
          <Button variant="secondary" onClick={() => setSentTo(null)}>
            Utiliser une autre adresse e-mail
          </Button>
        </div>
      ) : (
        <form noValidate onSubmit={handleSubmit} aria-label="Demander un nouveau mot de passe" className="flex flex-col gap-5">
          {form.formError && (
            <Alert id={form.alertId} tone="danger" title="La demande a échoué">
              {form.formError}
            </Alert>
          )}
          <FormField id={form.fieldId("email")} label="E-mail" error={form.fieldErrors.email} required>
            {(control) => (
              <Input
                {...control}
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  form.clearFieldError("email");
                }}
              />
            )}
          </FormField>
          <Button type="submit" aria-disabled={form.pending || undefined}>
            {form.pending ? "Envoi…" : "Envoyer le lien"}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

const confirmFields = ["new_password", "confirm_password"] as const;

function ConfirmReset({ token }: { token: string }) {
  const session = useSession();
  const form = useAccountForm({ formId: "reset-confirm", fields: confirmFields, context: "reset_confirm" });
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [done, setDone] = useState(false);
  const clearPasswords = () => {
    setPassword("");
    setConfirmation("");
  };
  useClearOnHide(clearPasswords);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const valid = form.validate(
      collectErrors([
        ["new_password", validateNewPassword(password)],
        ["confirm_password", validatePasswordConfirmation(password, confirmation)],
      ]),
    );
    if (!valid) return;
    const ok = await form.submit(() => session.requireManager().confirmPasswordReset(token, password));
    clearPasswords();
    if (ok) setDone(true);
  }

  return (
    <AuthLayout title="Choisis un nouveau mot de passe" description="Ton nouveau mot de passe remplace l'ancien.">
      {done ? (
        <div className="flex flex-col gap-4">
          <Alert tone="success" title="Ton mot de passe a été changé.">
            Connecte-toi avec ton nouveau mot de passe.
          </Alert>
          <Link href={accountRoutes.signIn} className={textLinkClasses}>
            Se connecter
          </Link>
        </div>
      ) : (
        <form noValidate onSubmit={handleSubmit} aria-label="Choisis un nouveau mot de passe" className="flex flex-col gap-5">
          {form.formError && (
            <Alert id={form.alertId} tone="danger" title="Le mot de passe n'a pas pu être changé">
              {form.formError}
              {form.errorCode === "invalid_token" && (
                <span className="mt-1 block">
                  <Link href={accountRoutes.resetPassword} className={textLinkClasses}>
                    Demander un nouveau lien
                  </Link>
                </span>
              )}
            </Alert>
          )}
          <FormField
            id={form.fieldId("new_password")}
            label="Nouveau mot de passe"
            hint={passwordPolicyHint}
            error={form.fieldErrors.new_password}
            required
          >
            {(control) => (
              <PasswordInput
                {...control}
                name="new_password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  form.clearFieldError("new_password");
                }}
              />
            )}
          </FormField>
          <FormField
            id={form.fieldId("confirm_password")}
            label="Confirme le nouveau mot de passe"
            error={form.fieldErrors.confirm_password}
            required
          >
            {(control) => (
              <PasswordInput
                {...control}
                name="confirm_password"
                autoComplete="new-password"
                value={confirmation}
                onChange={(event) => {
                  setConfirmation(event.target.value);
                  form.clearFieldError("confirm_password");
                }}
              />
            )}
          </FormField>
          <Button type="submit" aria-disabled={form.pending || undefined}>
            {form.pending ? "Enregistrement…" : "Changer le mot de passe"}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

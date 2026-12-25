"use client";

import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Pill } from "@/components/ui/pill";
import type { SessionManager } from "@/services/auth/session-manager";
import type { AccountResponse } from "@/types/accounts";
import { describeAccountError } from "../error-messages";
import { formatDate } from "../settings-format";
import { useAccountForm, useClearOnHide } from "../use-account-form";
import { collectErrors, validateNewEmail, validateRequired } from "../validation";
import { SettingsSection } from "./settings-section";

const emailFields = ["new_email", "current_password"] as const;

/** Email address: verification status, verification email, and change of address. */
export function EmailSection({ manager, account }: { manager: SessionManager; account: AccountResponse }) {
  return (
    <SettingsSection id="email-title" title="E-mail">
      <dl className="flex flex-col gap-1">
        <dt className="text-xs text-fg-subtle">Adresse actuelle</dt>
        <dd className="flex flex-wrap items-center gap-2 text-sm break-all text-fg">
          <span>{account.email}</span>
          {account.email_verified ? <Pill tone="success">Vérifiée</Pill> : <Pill tone="warning">Non vérifiée</Pill>}
        </dd>
      </dl>
      {!account.email_verified && <VerificationEmail manager={manager} />}
      <EmailChange manager={manager} account={account} />
    </SettingsSection>
  );
}

function VerificationEmail({ manager }: { manager: SessionManager }) {
  const [state, setState] = useState<"idle" | "pending" | "sent" | { error: string }>("idle");

  async function send() {
    if (state === "pending") return;
    setState("pending");
    try {
      await manager.requestVerificationEmail();
      setState("sent");
    } catch (error) {
      setState({ error: describeAccountError(error, "verification_email").message });
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {state === "sent" ? (
        <Alert tone="success" title="E-mail de vérification envoyé.">
          Ouvre le lien de l&apos;e-mail pour vérifier ton adresse.
        </Alert>
      ) : typeof state === "object" ? (
        <Alert tone="danger" title="L'e-mail n'a pas pu être envoyé">
          {state.error}
        </Alert>
      ) : null}
      {state !== "sent" && (
        <Button variant="secondary" className="self-start" aria-disabled={state === "pending" || undefined} onClick={send}>
          {state === "pending" ? "Envoi…" : "Envoyer l'e-mail de vérification"}
        </Button>
      )}
    </div>
  );
}

function EmailChange({ manager, account }: { manager: SessionManager; account: AccountResponse }) {
  const form = useAccountForm({ formId: "email-change", fields: emailFields, context: "email_change" });
  const [open, setOpen] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState<{ email: string; expiresAt: string } | null>(null);
  useClearOnHide(() => setPassword(""));

  function close() {
    setOpen(false);
    setNewEmail("");
    setPassword("");
    form.reset();
    form.focus("email-change-start");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const valid = form.validate(
      collectErrors([
        ["new_email", validateNewEmail(newEmail, account.email)],
        ["current_password", validateRequired(password, "Saisis ton mot de passe actuel.")],
      ]),
    );
    if (!valid) return;
    const ok = await form.submit(async () => {
      const result = await manager.requestEmailChange(newEmail.trim(), password);
      setSent({ email: result.new_email, expiresAt: result.expires_at });
    });
    setPassword("");
    if (ok) {
      setOpen(false);
      setNewEmail("");
    }
  }

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4">
      {sent && (
        <Alert tone="success" title="Regarde dans la nouvelle boîte mail.">
          Si {sent.email} peut être utilisée, un lien de confirmation y a été envoyé (valable jusqu&apos;au{" "}
          {formatDate(sent.expiresAt)}). Ton adresse ne change qu&apos;une fois ce lien ouvert ; d&apos;ici là, tu continues
          à te connecter avec {account.email}.
        </Alert>
      )}
      {!open ? (
        <Button
          id="email-change-start"
          variant="secondary"
          className="self-start"
          onClick={() => {
            setOpen(true);
            setSent(null);
            form.focus(form.fieldId("new_email"));
          }}
        >
          Changer d&apos;adresse e-mail…
        </Button>
      ) : (
        <form noValidate onSubmit={handleSubmit} aria-label="Changer d'adresse e-mail" className="flex flex-col gap-4">
          {form.formError && (
            <Alert id={form.alertId} tone="danger" title="L'adresse e-mail n'a pas été changée">
              {form.formError}
            </Alert>
          )}
          <FormField
            id={form.fieldId("new_email")}
            label="Nouvelle adresse e-mail"
            hint="Nous envoyons un lien de confirmation à cette adresse."
            error={form.fieldErrors.new_email}
            required
          >
            {(control) => (
              <Input
                {...control}
                type="email"
                name="new_email"
                autoComplete="email"
                inputMode="email"
                value={newEmail}
                onChange={(event) => {
                  setNewEmail(event.target.value);
                  form.clearFieldError("new_email");
                }}
              />
            )}
          </FormField>
          <FormField
            id={form.fieldId("current_password")}
            label="Mot de passe actuel"
            error={form.fieldErrors.current_password}
            required
          >
            {(control) => (
              <PasswordInput
                {...control}
                name="current_password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  form.clearFieldError("current_password");
                }}
              />
            )}
          </FormField>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="secondary" onClick={close}>
              Annuler
            </Button>
            <Button type="submit" aria-disabled={form.pending || undefined}>
              {form.pending ? "Envoi…" : "Envoyer le lien de confirmation"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

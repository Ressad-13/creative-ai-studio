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
    <SettingsSection id="email-title" title="Email">
      <dl className="flex flex-col gap-1">
        <dt className="text-xs text-fg-subtle">Current address</dt>
        <dd className="flex flex-wrap items-center gap-2 text-sm break-all text-fg">
          <span>{account.email}</span>
          {account.email_verified ? <Pill tone="success">Verified</Pill> : <Pill tone="warning">Not verified</Pill>}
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
        <Alert tone="success" title="Verification email sent.">
          Open the link in the email to verify your address.
        </Alert>
      ) : typeof state === "object" ? (
        <Alert tone="danger" title="The email could not be sent">
          {state.error}
        </Alert>
      ) : null}
      {state !== "sent" && (
        <Button variant="secondary" className="self-start" aria-disabled={state === "pending" || undefined} onClick={send}>
          {state === "pending" ? "Sending…" : "Send the verification email"}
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
        ["current_password", validateRequired(password, "Enter your current password.")],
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
        <Alert tone="success" title="Check the new mailbox.">
          If {sent.email} can be used, a confirmation link has been sent to it (valid until{" "}
          {formatDate(sent.expiresAt)}). Your address changes only once you open that link; until then you keep
          signing in with {account.email}.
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
          Change email address…
        </Button>
      ) : (
        <form noValidate onSubmit={handleSubmit} aria-label="Change email address" className="flex flex-col gap-4">
          {form.formError && (
            <Alert id={form.alertId} tone="danger" title="The email address was not changed">
              {form.formError}
            </Alert>
          )}
          <FormField
            id={form.fieldId("new_email")}
            label="New email address"
            hint="We send a confirmation link to this address."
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
            label="Current password"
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
              Cancel
            </Button>
            <Button type="submit" aria-disabled={form.pending || undefined}>
              {form.pending ? "Sending…" : "Send the confirmation link"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

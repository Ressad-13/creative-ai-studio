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
      title="Reset your password"
      description="Enter the email address of your account. We will send you a link to choose a new password."
      footer={
        <Link href={accountRoutes.signIn} className={textLinkClasses}>
          Back to sign in
        </Link>
      }
    >
      {sentTo ? (
        <div className="flex flex-col gap-4">
          <Alert tone="success" title="Check your inbox">
            If an account exists for {sentTo}, we sent it a link to reset the password. The link expires after a
            while; request a new one if needed.
          </Alert>
          <Button variant="secondary" onClick={() => setSentTo(null)}>
            Use another email address
          </Button>
        </div>
      ) : (
        <form noValidate onSubmit={handleSubmit} aria-label="Request a password reset" className="flex flex-col gap-5">
          {form.formError && (
            <Alert id={form.alertId} tone="danger" title="The request failed">
              {form.formError}
            </Alert>
          )}
          <FormField id={form.fieldId("email")} label="Email" error={form.fieldErrors.email} required>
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
            {form.pending ? "Sending…" : "Send the reset link"}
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
    <AuthLayout title="Choose a new password" description="Your new password replaces the old one.">
      {done ? (
        <div className="flex flex-col gap-4">
          <Alert tone="success" title="Your password has been changed.">
            Sign in with your new password.
          </Alert>
          <Link href={accountRoutes.signIn} className={textLinkClasses}>
            Sign in
          </Link>
        </div>
      ) : (
        <form noValidate onSubmit={handleSubmit} aria-label="Choose a new password" className="flex flex-col gap-5">
          {form.formError && (
            <Alert id={form.alertId} tone="danger" title="The password could not be changed">
              {form.formError}
              {form.errorCode === "invalid_token" && (
                <span className="mt-1 block">
                  <Link href={accountRoutes.resetPassword} className={textLinkClasses}>
                    Request a new link
                  </Link>
                </span>
              )}
            </Alert>
          )}
          <FormField
            id={form.fieldId("new_password")}
            label="New password"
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
            label="Confirm new password"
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
            {form.pending ? "Saving…" : "Change password"}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

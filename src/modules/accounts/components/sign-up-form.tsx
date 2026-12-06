"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { useSession } from "@/hooks/use-session";
import { describeAccountError } from "../error-messages";
import { useAccountForm, useClearOnHide } from "../use-account-form";
import {
  collectErrors,
  normalizeDisplayName,
  passwordPolicyHint,
  validateEmail,
  validateNewPassword,
  validatePasswordConfirmation,
} from "../validation";
import { textLinkClasses } from "./auth-layout";
import { accountRoutes } from "../routes";

const fields = ["email", "display_name", "password", "confirm_password"] as const;

export function SignUpForm() {
  const router = useRouter();
  const session = useSession();
  const form = useAccountForm({ formId: "sign-up", fields, context: "sign_up" });
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  /** Account created but the automatic sign-in failed (e.g. rate limit). */
  const [createdButSignedOut, setCreatedButSignedOut] = useState<string | null>(null);

  const clearPasswords = () => {
    setPassword("");
    setConfirmation("");
  };
  useClearOnHide(clearPasswords);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const valid = form.validate(
      collectErrors([
        ["email", validateEmail(email)],
        ["password", validateNewPassword(password)],
        ["confirm_password", validatePasswordConfirmation(password, confirmation)],
      ]),
    );
    if (!valid) return;
    let signedIn = false;
    const ok = await form.submit(async () => {
      const name = normalizeDisplayName(displayName);
      const result = await session.requireManager().signUp({
        email: email.trim(),
        password,
        ...(name ? { display_name: name } : {}),
      });
      signedIn = result.signedIn;
      if (!result.signedIn) {
        setCreatedButSignedOut(describeAccountError(result.signInError, "sign_in").message);
      }
    });
    if (!ok) return;
    clearPasswords();
    if (signedIn) router.push(accountRoutes.settings);
  }

  if (createdButSignedOut) {
    return (
      <div className="flex flex-col gap-4">
        <Alert tone="success" title="Your account has been created.">
          We could not sign you in automatically: {createdButSignedOut}
        </Alert>
        <Link href={accountRoutes.signIn} className={textLinkClasses}>
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <form noValidate onSubmit={handleSubmit} aria-label="Create an account" className="flex flex-col gap-5">
      {form.formError && (
        <Alert id={form.alertId} tone="danger" title="The account could not be created">
          {form.formError}
          {form.errorCode === "email_taken" && (
            <span className="mt-1 flex flex-wrap gap-x-4">
              <Link href={accountRoutes.signIn} className={textLinkClasses}>
                Sign in
              </Link>
              <Link href={accountRoutes.resetPassword} className={textLinkClasses}>
                Reset your password
              </Link>
            </span>
          )}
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
      <FormField
        id={form.fieldId("display_name")}
        label="Display name"
        hint="Shown in the app instead of your email address."
        error={form.fieldErrors.display_name}
      >
        {(control) => (
          <Input
            {...control}
            type="text"
            name="display_name"
            autoComplete="nickname"
            value={displayName}
            onChange={(event) => {
              setDisplayName(event.target.value);
              form.clearFieldError("display_name");
            }}
          />
        )}
      </FormField>
      <FormField
        id={form.fieldId("password")}
        label="Password"
        hint={passwordPolicyHint}
        error={form.fieldErrors.password}
        required
      >
        {(control) => (
          <PasswordInput
            {...control}
            name="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              form.clearFieldError("password");
            }}
          />
        )}
      </FormField>
      <FormField
        id={form.fieldId("confirm_password")}
        label="Confirm password"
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
        {form.pending ? "Creating your account…" : "Create account"}
      </Button>
    </form>
  );
}

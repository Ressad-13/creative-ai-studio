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
import { useAccountForm, useClearOnHide } from "../use-account-form";
import { collectErrors, safeRedirectPath, validateEmail, validateRequired } from "../validation";
import { textLinkClasses } from "./auth-layout";
import { accountRoutes } from "../routes";

const fields = ["email", "password"] as const;

export function SignInForm() {
  const router = useRouter();
  const session = useSession();
  const form = useAccountForm({ formId: "sign-in", fields, context: "sign_in" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [redirecting, setRedirecting] = useState(false);
  useClearOnHide(() => setPassword(""));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const valid = form.validate(
      collectErrors([
        ["email", validateEmail(email)],
        ["password", validateRequired(password, "Enter your password.")],
      ]),
    );
    if (!valid) return;
    const ok = await form.submit(async () => {
      await session.requireManager().signIn(email.trim(), password);
    });
    if (ok) {
      setPassword("");
      setRedirecting(true);
      // Read at submit time so the form stays part of the static shell.
      const next = new URLSearchParams(window.location.search).get("next");
      router.push(safeRedirectPath(next));
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} aria-label="Sign in" className="flex flex-col gap-5">
      {session.status === "signed_in" && session.account && !form.pending && !redirecting && (
        <Alert tone="info" title={`You are signed in as ${session.account.email}.`}>
          <Link href={accountRoutes.settings} className={textLinkClasses}>
            Go to your account
          </Link>
        </Alert>
      )}
      {form.formError && (
        <Alert id={form.alertId} tone="danger" title="Sign-in failed">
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
      <FormField id={form.fieldId("password")} label="Password" error={form.fieldErrors.password} required>
        {(control) => (
          <PasswordInput
            {...control}
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              form.clearFieldError("password");
            }}
          />
        )}
      </FormField>
      <div className="-mt-2 flex justify-end">
        <Link href={accountRoutes.resetPassword} className={textLinkClasses}>
          Forgot your password?
        </Link>
      </div>
      <Button type="submit" aria-disabled={form.pending || undefined}>
        {form.pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}

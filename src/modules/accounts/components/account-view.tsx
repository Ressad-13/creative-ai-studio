"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { isApiError } from "@/services/api/client";
import type { SessionManager } from "@/services/auth/session-manager";
import type { AccountResponse } from "@/types/accounts";
import { describeAccountError } from "../error-messages";
import { useAccountForm, useClearOnHide } from "../use-account-form";
import {
  collectErrors,
  normalizeDisplayName,
  passwordPolicyHint,
  validateNewPassword,
  validatePasswordConfirmation,
  validateRequired,
} from "../validation";
import { accountRoutes, signInWithReturn } from "../routes";

/** /account: profile, password, sign-out and deletion. */
export function AccountView() {
  const session = useSession();
  const [deleted, setDeleted] = useState(false);

  return (
    <div className="mx-auto flex w-full max-w-2xl animate-fade-in flex-col gap-6 px-4 py-6 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-2">
        <p className="text-xs font-medium tracking-[0.08em] text-accent uppercase">Settings</p>
        <h1 className="text-2xl font-semibold tracking-tight text-fg sm:text-[28px]">Your account</h1>
      </header>

      {deleted && session.status !== "signed_in" ? (
        <Alert tone="success" title="Your account has been deleted.">
          Your account and its data have been removed. You have been signed out.
        </Alert>
      ) : session.status === "loading" || !session.manager ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-4">
          <span className="sr-only">Checking your session…</span>
          <Skeleton className="h-40" />
          <Skeleton className="h-56" />
        </div>
      ) : session.status === "signed_out" || !session.account ? (
        <SignedOut restoreError={session.restoreError} manager={session.manager} />
      ) : (
        <SignedIn manager={session.manager} account={session.account} onDeleted={() => setDeleted(true)} />
      )}
    </div>
  );
}

function SignedOut({ restoreError, manager }: { restoreError: unknown; manager: SessionManager }) {
  const [retrying, setRetrying] = useState(false);
  return (
    <Card>
      <CardBody className="flex flex-col gap-4 pt-5">
        {restoreError ? (
          <Alert tone="warning" title="We could not check your session.">
            {describeAccountError(restoreError, "sign_in").message}
          </Alert>
        ) : (
          <p className="text-sm text-fg-muted">You are signed out. Sign in to manage your account.</p>
        )}
        <div className="flex flex-wrap gap-2">
          {restoreError ? (
            <Button
              aria-disabled={retrying || undefined}
              onClick={async () => {
                setRetrying(true);
                await manager.restore();
                setRetrying(false);
              }}
            >
              {retrying ? "Checking…" : "Try again"}
            </Button>
          ) : null}
          <ButtonLink
            href={signInWithReturn(accountRoutes.settings)}
            variant={restoreError ? "secondary" : "primary"}
          >
            Sign in
          </ButtonLink>
          <ButtonLink href={accountRoutes.signUp} variant="secondary">
            Create an account
          </ButtonLink>
        </div>
      </CardBody>
    </Card>
  );
}

interface SignedInProps {
  manager: SessionManager;
  account: AccountResponse;
  onDeleted: () => void;
}

function SignedIn({ manager, account, onDeleted }: SignedInProps) {
  return (
    <>
      <ProfileCard manager={manager} account={account} />
      <PasswordCard manager={manager} />
      <SignOutCard manager={manager} />
      <DeleteAccountCard manager={manager} onDeleted={onDeleted} />
    </>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <Card>
        <CardHeader>
          <CardTitle id={id} className="text-base">
            {title}
          </CardTitle>
        </CardHeader>
        <CardBody className="flex flex-col gap-4">{children}</CardBody>
      </Card>
    </section>
  );
}

const profileFields = ["display_name"] as const;

function ProfileCard({ manager, account }: { manager: SessionManager; account: AccountResponse }) {
  const form = useAccountForm({ formId: "profile", fields: profileFields, context: "profile" });
  const [displayName, setDisplayName] = useState(account.display_name ?? "");
  const [baseVersion, setBaseVersion] = useState(account.version);
  const [saved, setSaved] = useState(false);
  const [verification, setVerification] = useState<"idle" | "pending" | "sent" | { error: string }>("idle");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    const ok = await form.submit(async () => {
      try {
        const updated = await manager.updateDisplayName(normalizeDisplayName(displayName), baseVersion);
        setDisplayName(updated.display_name ?? "");
        setBaseVersion(updated.version);
      } catch (error) {
        if (isApiError(error) && error.code === "version_conflict") {
          // Load the latest version so the user can review it and save again.
          const latest = await manager.reloadAccount().catch(() => null);
          if (latest) {
            setDisplayName(latest.display_name ?? "");
            setBaseVersion(latest.version);
          }
        }
        throw error;
      }
    });
    setSaved(ok);
  }

  async function sendVerification() {
    setVerification("pending");
    try {
      await manager.requestVerificationEmail();
      setVerification("sent");
    } catch (error) {
      setVerification({ error: describeAccountError(error, "verification_email").message });
    }
  }

  return (
    <Section id="profile-title" title="Profile">
      <dl className="flex flex-col gap-1">
        <dt className="text-xs text-fg-subtle">Email</dt>
        <dd className="flex flex-wrap items-center gap-2 text-sm break-all text-fg">
          <span>{account.email}</span>
          {account.email_verified ? (
            <Pill tone="success">Verified</Pill>
          ) : (
            <Pill tone="warning">Not verified</Pill>
          )}
        </dd>
      </dl>

      {!account.email_verified && (
        <div className="flex flex-col gap-3">
          {verification === "sent" ? (
            <Alert tone="success" title="Verification email sent.">
              Open the link in the email to verify your address.
            </Alert>
          ) : typeof verification === "object" ? (
            <Alert tone="danger" title="The email could not be sent">
              {verification.error}
            </Alert>
          ) : null}
          {verification !== "sent" && (
            <Button
              variant="secondary"
              className="self-start"
              aria-disabled={verification === "pending" || undefined}
              onClick={() => verification !== "pending" && sendVerification()}
            >
              {verification === "pending" ? "Sending…" : "Send the verification email"}
            </Button>
          )}
        </div>
      )}

      <form noValidate onSubmit={handleSubmit} aria-label="Profile" className="flex flex-col gap-4">
        {form.formError && (
          <Alert
            id={form.alertId}
            tone={form.errorCode === "version_conflict" ? "warning" : "danger"}
            title="Your profile was not saved"
          >
            {form.formError}
          </Alert>
        )}
        {saved && !form.formError && <Alert tone="success" title="Profile saved." />}
        <FormField
          id={form.fieldId("display_name")}
          label="Display name"
          hint="Leave empty to use your email address."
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
                setSaved(false);
                form.clearFieldError("display_name");
              }}
            />
          )}
        </FormField>
        <Button type="submit" className="self-start" aria-disabled={form.pending || undefined}>
          {form.pending ? "Saving…" : "Save profile"}
        </Button>
      </form>
    </Section>
  );
}

const passwordFields = ["current_password", "new_password", "confirm_password"] as const;

function PasswordCard({ manager }: { manager: SessionManager }) {
  const form = useAccountForm({ formId: "password", fields: passwordFields, context: "change_password" });
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [changed, setChanged] = useState(false);
  const clearPasswords = () => {
    setCurrent("");
    setNext("");
    setConfirmation("");
  };
  useClearOnHide(clearPasswords);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setChanged(false);
    const valid = form.validate(
      collectErrors([
        ["current_password", validateRequired(current, "Enter your current password.")],
        ["new_password", validateNewPassword(next)],
        ["confirm_password", validatePasswordConfirmation(next, confirmation)],
      ]),
    );
    if (!valid) return;
    const ok = await form.submit(() => manager.changePassword(current, next));
    if (ok) {
      clearPasswords();
      setChanged(true);
    }
  }

  return (
    <Section id="password-title" title="Password">
      <form noValidate onSubmit={handleSubmit} aria-label="Change password" className="flex flex-col gap-4">
        {form.formError && (
          <Alert id={form.alertId} tone="danger" title="The password was not changed">
            {form.formError}
          </Alert>
        )}
        {changed && <Alert tone="success" title="Your password has been changed." />}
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
              value={current}
              onChange={(event) => {
                setCurrent(event.target.value);
                form.clearFieldError("current_password");
              }}
            />
          )}
        </FormField>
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
              value={next}
              onChange={(event) => {
                setNext(event.target.value);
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
        <Button type="submit" className="self-start" aria-disabled={form.pending || undefined}>
          {form.pending ? "Changing…" : "Change password"}
        </Button>
      </form>
    </Section>
  );
}

function SignOutCard({ manager }: { manager: SessionManager }) {
  const [pending, setPending] = useState(false);
  return (
    <Section id="sign-out-title" title="Session">
      <p>Sign out of this browser. Your account and your work are kept.</p>
      <Button
        variant="secondary"
        className="self-start"
        aria-disabled={pending || undefined}
        onClick={async () => {
          if (pending) return;
          setPending(true);
          // Always succeeds locally, even when the server cannot be reached.
          await manager.signOut();
        }}
      >
        {pending ? "Signing out…" : "Sign out"}
      </Button>
    </Section>
  );
}

const deleteFields = ["password"] as const;

function DeleteAccountCard({ manager, onDeleted }: { manager: SessionManager; onDeleted: () => void }) {
  const form = useAccountForm({ formId: "delete-account", fields: deleteFields, context: "delete_account" });
  const [confirming, setConfirming] = useState(false);
  const [password, setPassword] = useState("");
  useClearOnHide(() => {
    setPassword("");
    setConfirming(false);
  });

  function cancel() {
    setConfirming(false);
    setPassword("");
    form.reset();
    form.focus("delete-account-start");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.validate(collectErrors([["password", validateRequired(password, "Enter your password to confirm.")]]))) {
      return;
    }
    await form.submit(async () => {
      await manager.deleteAccount(password);
      onDeleted();
    });
    setPassword("");
  }

  return (
    <Section id="delete-title" title="Delete account">
      <p>
        Deleting your account permanently removes it and all its data. This cannot be undone.
      </p>
      {!confirming ? (
        <Button
          id="delete-account-start"
          variant="dangerOutline"
          className="self-start"
          onClick={() => {
            setConfirming(true);
            form.focus(form.fieldId("password"));
          }}
        >
          Delete my account…
        </Button>
      ) : (
        <form
          noValidate
          onSubmit={handleSubmit}
          aria-label="Confirm account deletion"
          className="flex flex-col gap-4 rounded-md border border-danger/35 bg-danger/5 p-4"
        >
          <Alert tone="warning" title="Are you sure?">
            Enter your password and confirm. Your account will be deleted immediately.
          </Alert>
          {form.formError && (
            <Alert id={form.alertId} tone="danger" title="The account was not deleted">
              {form.formError}
            </Alert>
          )}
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
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="secondary" onClick={cancel}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              aria-disabled={form.pending || undefined}
            >
              {form.pending ? "Deleting…" : "Permanently delete my account"}
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}

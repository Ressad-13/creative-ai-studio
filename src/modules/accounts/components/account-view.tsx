"use client";

import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { isApiError } from "@/services/api/client";
import type { SessionManager } from "@/services/auth/session-manager";
import type { AccountResponse } from "@/types/accounts";
import { describeAccountError } from "../error-messages";
import { useAccountForm, useClearOnHide } from "../use-account-form";
import {
  DELETE_CONFIRMATION_PHRASE,
  collectErrors,
  normalizeDisplayName,
  validateDeleteConfirmation,
  passwordPolicyHint,
  validateNewPassword,
  validatePasswordConfirmation,
  validateRequired,
} from "../validation";
import { accountRoutes, signInWithReturn } from "../routes";
import { DataSection } from "./data-section";
import { EmailSection } from "./email-section";
import { MeHeader } from "./me-header";
import { SessionsSection } from "./sessions-section";
import { SettingsSection as Section } from "./settings-section";

/** /account/settings: profile, email, password, sessions, data export and deletion. */
export function AccountView() {
  const session = useSession();
  const [deleted, setDeleted] = useState(false);

  return (
    <div className="mx-auto flex w-full max-w-2xl animate-fade-in flex-col gap-8 px-5 pt-5 pb-10 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-2">
        <h1 className="font-display text-[40px] leading-none tracking-tight text-fg">Ton compte</h1>
      </header>

      {deleted && session.status !== "signed_in" ? (
        <Alert tone="success" title="Ton compte a été supprimé.">
          Ton compte et ses données ont été supprimés. Tu as été déconnecté.
        </Alert>
      ) : session.status === "loading" || !session.manager ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-4">
          <span className="sr-only">Vérification de ta session…</span>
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
          <Alert tone="warning" title="Impossible de vérifier ta session.">
            {describeAccountError(restoreError, "sign_in").message}
          </Alert>
        ) : (
          <p className="text-sm text-fg-muted">Tu es déconnecté. Connecte-toi pour gérer ton compte.</p>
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
              {retrying ? "Vérification…" : "Réessayer"}
            </Button>
          ) : null}
          <ButtonLink
            href={signInWithReturn(accountRoutes.settings)}
            variant={restoreError ? "secondary" : "primary"}
          >
            Se connecter
          </ButtonLink>
          <ButtonLink href={accountRoutes.signUp} variant="secondary">
            Créer un compte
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
      <MeHeader account={account} />
      <ProfileCard manager={manager} account={account} />
      <EmailSection manager={manager} account={account} />
      <PasswordCard manager={manager} />
      <SessionsSection manager={manager} />
      <DataSection manager={manager} />
      <DeleteAccountCard manager={manager} onDeleted={onDeleted} />
    </>
  );
}

const profileFields = ["display_name"] as const;

function ProfileCard({ manager, account }: { manager: SessionManager; account: AccountResponse }) {
  const form = useAccountForm({ formId: "profile", fields: profileFields, context: "profile" });
  const [displayName, setDisplayName] = useState(account.display_name ?? "");
  const [baseVersion, setBaseVersion] = useState(account.version);
  const [saved, setSaved] = useState(false);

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

  return (
    <Section id="profile-title" title="Profil">
      <form noValidate onSubmit={handleSubmit} aria-label="Profil" className="flex flex-col gap-4">
        {form.formError && (
          <Alert
            id={form.alertId}
            tone={form.errorCode === "version_conflict" ? "warning" : "danger"}
            title="Ton profil n'a pas été enregistré"
          >
            {form.formError}
          </Alert>
        )}
        {saved && !form.formError && <Alert tone="success" title="Profil enregistré." />}
        <FormField
          id={form.fieldId("display_name")}
          label="Nom affiché"
          hint="Laisse vide pour utiliser ton adresse e-mail."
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
          {form.pending ? "Enregistrement…" : "Enregistrer le profil"}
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
        ["current_password", validateRequired(current, "Saisis ton mot de passe actuel.")],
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
    <Section id="password-title" title="Mot de passe">
      <form noValidate onSubmit={handleSubmit} aria-label="Changer le mot de passe" className="flex flex-col gap-4">
        {form.formError && (
          <Alert id={form.alertId} tone="danger" title="Le mot de passe n'a pas été changé">
            {form.formError}
          </Alert>
        )}
        {changed && (
          <Alert tone="success" title="Ton mot de passe a été changé.">
            Tes autres sessions ont été déconnectées ; celle-ci reste connectée.
          </Alert>
        )}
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
        <Button type="submit" className="self-start" aria-disabled={form.pending || undefined}>
          {form.pending ? "Modification…" : "Changer le mot de passe"}
        </Button>
      </form>
    </Section>
  );
}

const deleteFields = ["password", "confirmation"] as const;

function DeleteAccountCard({ manager, onDeleted }: { manager: SessionManager; onDeleted: () => void }) {
  const form = useAccountForm({ formId: "delete-account", fields: deleteFields, context: "delete_account" });
  const [confirming, setConfirming] = useState(false);
  const [password, setPassword] = useState("");
  const [phrase, setPhrase] = useState("");
  useClearOnHide(() => {
    setPassword("");
    setPhrase("");
    setConfirming(false);
  });

  function cancel() {
    setConfirming(false);
    setPassword("");
    setPhrase("");
    form.reset();
    form.focus("delete-account-start");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const valid = form.validate(
      collectErrors([
        ["password", validateRequired(password, "Saisis ton mot de passe pour confirmer.")],
        ["confirmation", validateDeleteConfirmation(phrase)],
      ]),
    );
    if (!valid) return;
    await form.submit(async () => {
      await manager.deleteAccount(password);
      onDeleted();
    });
    setPassword("");
  }

  return (
    <Section id="delete-title" title="Zone sensible">
      <p className="text-sm text-fg-muted">
        Supprimer ton compte l&apos;efface définitivement, avec ses projets, médias, générations et sessions. C&apos;est irréversible. Télécharge d&apos;abord tes données si tu veux en garder une copie.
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
          Supprimer mon compte…
        </Button>
      ) : (
        <form
          noValidate
          onSubmit={handleSubmit}
          aria-label="Confirmer la suppression du compte"
          className="flex flex-col gap-4 rounded-md border border-danger/35 bg-danger/5 p-4"
        >
          <Alert tone="warning" title="Tu es sûr ?">
            Saisis ton mot de passe et tape {DELETE_CONFIRMATION_PHRASE}. Ton compte sera supprimé immédiatement.
          </Alert>
          {form.formError && (
            <Alert id={form.alertId} tone="danger" title="Le compte n'a pas été supprimé">
              {form.formError}
            </Alert>
          )}
          <FormField id={form.fieldId("password")} label="Mot de passe" error={form.fieldErrors.password} required>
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
          <FormField
            id={form.fieldId("confirmation")}
            label={`Tape ${DELETE_CONFIRMATION_PHRASE} pour confirmer`}
            error={form.fieldErrors.confirmation}
            required
          >
            {(control) => (
              <Input
                {...control}
                type="text"
                name="confirmation"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                value={phrase}
                onChange={(event) => {
                  setPhrase(event.target.value);
                  form.clearFieldError("confirmation");
                }}
              />
            )}
          </FormField>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="secondary" onClick={cancel}>
              Annuler
            </Button>
            <Button
              type="submit"
              variant="danger"
              aria-disabled={form.pending || undefined}
            >
              {form.pending ? "Suppression…" : "Supprimer définitivement mon compte"}
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}

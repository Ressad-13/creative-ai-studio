import { PASSWORD_POLICY } from "@/types/accounts";
import { accountRoutes } from "./routes";

/**
 * Client-side validation of the account forms. It mirrors the API rules so
 * that users get immediate feedback; the API remains the authority and its
 * 422 details are shown as well. Each function returns an error message, or
 * null when the value is valid.
 */

/** Length in characters (code points), as counted by the API. */
export function characterCount(value: string): number {
  return [...value].length;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(value: string): string | null {
  const email = value.trim();
  if (email === "") return "Saisis ton adresse e-mail.";
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) return "Saisis une adresse e-mail valide, comme nom@exemple.com.";
  return null;
}

/** Policy for a new password (sign-up, change, reset). */
export function validateNewPassword(value: string): string | null {
  const length = characterCount(value);
  if (length === 0) return "Saisis un mot de passe.";
  if (length < PASSWORD_POLICY.minLength) {
    return `Utilise au moins ${PASSWORD_POLICY.minLength} caractères (${length} pour l'instant).`;
  }
  if (length > PASSWORD_POLICY.maxLength) return `Utilise au maximum ${PASSWORD_POLICY.maxLength} caractères.`;
  return null;
}

export function validatePasswordConfirmation(password: string, confirmation: string): string | null {
  if (confirmation === "") return "Confirme le mot de passe.";
  if (password !== confirmation) return "Les mots de passe ne correspondent pas.";
  return null;
}

/** An existing password (sign-in, confirmations): only required, never checked against the policy. */
export function validateRequired(value: string, message: string): string | null {
  return value === "" ? message : null;
}

export const passwordPolicyHint = `De ${PASSWORD_POLICY.minLength} à ${PASSWORD_POLICY.maxLength} caractères.`;

/** Normalizes an optional display name: trimmed, null when empty. */
export function normalizeDisplayName(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export type FieldErrors<Field extends string> = Partial<Record<Field, string>>;

/** Keeps only the fields with an error, in the given order (first = first to focus). */
export function collectErrors<Field extends string>(
  checks: ReadonlyArray<readonly [Field, string | null]>,
): FieldErrors<Field> {
  const errors: FieldErrors<Field> = {};
  for (const [field, message] of checks) if (message) errors[field] = message;
  return errors;
}

export function hasErrors(errors: Record<string, string | undefined>): boolean {
  return Object.values(errors).some(Boolean);
}

/**
 * Accepts only same-origin relative paths for post-sign-in redirects
 * (prevents open redirects such as //evil.example or /\evil.example).
 */
export function safeRedirectPath(
  value: string | null | undefined,
  fallback: string = accountRoutes.settings,
): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  return value;
}

/** A new email address: valid and different from the current one (case-insensitive). */
export function validateNewEmail(value: string, currentEmail: string): string | null {
  const invalid = validateEmail(value);
  if (invalid) return invalid === "Saisis ton adresse e-mail." ? "Saisis la nouvelle adresse e-mail." : invalid;
  if (value.trim().toLowerCase() === currentEmail.trim().toLowerCase()) return "Saisis une autre adresse e-mail.";
  return null;
}

/** Phrase to type before an account can be deleted. */
export const DELETE_CONFIRMATION_PHRASE = "DELETE";

export function validateDeleteConfirmation(value: string): string | null {
  if (value.trim() === "") return `Tape ${DELETE_CONFIRMATION_PHRASE} pour confirmer.`;
  if (value.trim() !== DELETE_CONFIRMATION_PHRASE) {
    return `Tape ${DELETE_CONFIRMATION_PHRASE} en majuscules, exactement comme affiché.`;
  }
  return null;
}

import { isApiError } from "@/services/api/client";

/**
 * Turns API failures into clear, user-facing messages for the account forms.
 * Raw server errors (5xx bodies, stack traces) are never shown.
 */
export type AccountFormContext =
  | "sign_in"
  | "sign_up"
  | "profile"
  | "change_password"
  | "delete_account"
  | "reset_request"
  | "reset_confirm"
  | "verify_email"
  | "verification_email"
  | "sign_out"
  | "email_change"
  | "sessions"
  | "export";

export interface FormError {
  /** Message for the form-level alert. */
  message: string;
  /** Field-level messages, keyed by the API field name. */
  fieldErrors: Record<string, string>;
  code?: string;
}

/** "45 seconds", "1 minute", "3 minutes", "1 hour 5 minutes". */
export function formatRetryDelay(seconds: number): string {
  const total = Math.max(1, Math.ceil(seconds));
  const plural = (value: number, unit: string) => `${value} ${unit}${value < 2 ? "" : "s"}`;
  if (total < 60) return plural(total, "seconde");
  const minutes = Math.ceil(total / 60);
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? plural(hours, "heure") : `${plural(hours, "heure")} ${plural(rest, "minute")}`;
}

const passwordField: Partial<Record<AccountFormContext, string>> = {
  change_password: "current_password",
  delete_account: "password",
  email_change: "current_password",
};

/** Maps 422 details ({location: ["body", "email"], message}) to fields. */
function detailFieldErrors(details: { location: (string | number)[]; message: string }[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const detail of details) {
    const field = detail.location.filter((part) => typeof part === "string" && part !== "body").at(-1);
    if (typeof field === "string" && !errors[field]) errors[field] = detail.message;
  }
  return errors;
}

export function describeAccountError(error: unknown, context: AccountFormContext): FormError {
  if (!isApiError(error)) {
    return { message: "Un problème est survenu dans l'app. Recharge la page et réessaie.", fieldErrors: {} };
  }
  const { code } = error;
  if (error.kind === "network") {
    return {
      message: "Impossible de joindre le serveur. Vérifie ta connexion et réessaie.",
      fieldErrors: {},
      code: "network_error",
    };
  }
  if (error.kind === "timeout") {
    return { message: "Le serveur a mis trop de temps à répondre. Réessaie.", fieldErrors: {}, code: "timeout" };
  }
  if (error.kind === "invalid_response") {
    return { message: "Le serveur a envoyé une réponse inattendue. Réessaie plus tard.", fieldErrors: {} };
  }

  if (error.status === 429 || code === "too_many_attempts" || code === "too_many_requests") {
    const wait = error.retryAfter !== undefined ? `dans ${formatRetryDelay(error.retryAfter)}` : "dans quelques minutes";
    return {
      message:
        code === "too_many_attempts"
          ? `Trop de tentatives. Pour ta sécurité, réessaie ${wait}.`
          : `Trop de demandes. Réessaie ${wait}.`,
      fieldErrors: {},
      code: code ?? "too_many_requests",
    };
  }

  switch (code) {
    case "email_unchanged":
      return {
        message: "C'est déjà ton adresse e-mail.",
        fieldErrors: { new_email: "Saisis une autre adresse e-mail." },
        code,
      };
    case "session_not_found":
      return {
        message: "Cette session est déjà terminée. La liste a été actualisée.",
        fieldErrors: {},
        code,
      };
    case "email_taken":
      if (context === "verify_email") {
        return {
          message:
            "Un autre compte utilise maintenant cette adresse, ton adresse n'a donc pas été changée. Recommence le changement depuis la page de ton compte.",
          fieldErrors: {},
          code,
        };
      }
      return {
        message: "Un compte existe déjà avec cette adresse e-mail.",
        fieldErrors: { email: "Cette adresse e-mail est déjà utilisée. Connecte-toi ou réinitialise ton mot de passe." },
        code,
      };
    case "invalid_credentials": {
      const field = passwordField[context];
      if (field) {
        return { message: "Le mot de passe est incorrect.", fieldErrors: { [field]: "Ce mot de passe est incorrect." }, code };
      }
      return { message: "L'adresse e-mail ou le mot de passe est incorrect.", fieldErrors: {}, code };
    }
    case "version_conflict":
      return {
        message:
          "Ton profil a été modifié ailleurs (un autre onglet ou appareil). La dernière version est affichée : vérifie-la et enregistre à nouveau.",
        fieldErrors: {},
        code,
      };
    case "invalid_token":
      return {
        message:
          context === "verify_email"
            ? "Ce lien de vérification est invalide ou a expiré. Demandes-en un nouveau depuis la page de ton compte."
            : "Ce lien est invalide ou a expiré. Demande un nouveau lien ci-dessous.",
        fieldErrors: {},
        code,
      };
    case "invalid_refresh_token":
    case "unauthorized":
      return { message: "Ta session est terminée. Reconnecte-toi.", fieldErrors: {}, code };
  }

  if (error.status === 401) return { message: "Ta session est terminée. Reconnecte-toi.", fieldErrors: {}, code };
  if (error.status === 422 || error.status === 400) {
    const fieldErrors = detailFieldErrors(error.details);
    return {
      message: Object.keys(fieldErrors).length ? "Vérifie les champs signalés." : error.message,
      fieldErrors,
      code,
    };
  }
  if (error.status !== undefined && error.status >= 500) {
    return { message: "Le serveur a rencontré un problème. Réessaie dans un instant.", fieldErrors: {}, code };
  }
  // Other 4xx: the API message is written for users.
  return { message: error.message, fieldErrors: {}, code };
}

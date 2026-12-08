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
  const plural = (value: number, unit: string) => `${value} ${unit}${value === 1 ? "" : "s"}`;
  if (total < 60) return plural(total, "second");
  const minutes = Math.ceil(total / 60);
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? plural(hours, "hour") : `${plural(hours, "hour")} ${plural(rest, "minute")}`;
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
    return { message: "Something went wrong in the app. Reload the page and try again.", fieldErrors: {} };
  }
  const { code } = error;
  if (error.kind === "network") {
    return {
      message: "We could not reach the server. Check your connection and try again.",
      fieldErrors: {},
      code: "network_error",
    };
  }
  if (error.kind === "timeout") {
    return { message: "The server took too long to respond. Try again.", fieldErrors: {}, code: "timeout" };
  }
  if (error.kind === "invalid_response") {
    return { message: "The server sent an unexpected response. Try again later.", fieldErrors: {} };
  }

  if (error.status === 429 || code === "too_many_attempts" || code === "too_many_requests") {
    const wait = error.retryAfter !== undefined ? `in ${formatRetryDelay(error.retryAfter)}` : "in a few minutes";
    return {
      message:
        code === "too_many_attempts"
          ? `Too many attempts. For your security, try again ${wait}.`
          : `Too many requests. Try again ${wait}.`,
      fieldErrors: {},
      code: code ?? "too_many_requests",
    };
  }

  switch (code) {
    case "email_unchanged":
      return {
        message: "This is already your email address.",
        fieldErrors: { new_email: "Enter a different email address." },
        code,
      };
    case "session_not_found":
      return {
        message: "This session has already ended. The list has been refreshed.",
        fieldErrors: {},
        code,
      };
    case "email_taken":
      if (context === "verify_email") {
        return {
          message:
            "Another account now uses this email address, so your address was not changed. Start a new email change from your account page.",
          fieldErrors: {},
          code,
        };
      }
      return {
        message: "An account already exists with this email address.",
        fieldErrors: { email: "This email address is already in use. Sign in or reset your password." },
        code,
      };
    case "invalid_credentials": {
      const field = passwordField[context];
      if (field) {
        return { message: "The password is incorrect.", fieldErrors: { [field]: "This password is incorrect." }, code };
      }
      return { message: "The email address or password is incorrect.", fieldErrors: {}, code };
    }
    case "version_conflict":
      return {
        message:
          "Your profile was changed somewhere else (another tab or device). The latest version is now shown: review it and save again.",
        fieldErrors: {},
        code,
      };
    case "invalid_token":
      return {
        message:
          context === "verify_email"
            ? "This verification link is invalid or has expired. Request a new one from your account page."
            : "This reset link is invalid or has expired. Request a new link below.",
        fieldErrors: {},
        code,
      };
    case "invalid_refresh_token":
    case "unauthorized":
      return { message: "Your session has ended. Sign in again.", fieldErrors: {}, code };
  }

  if (error.status === 401) return { message: "Your session has ended. Sign in again.", fieldErrors: {}, code };
  if (error.status === 422 || error.status === 400) {
    const fieldErrors = detailFieldErrors(error.details);
    return {
      message: Object.keys(fieldErrors).length ? "Check the highlighted fields." : error.message,
      fieldErrors,
      code,
    };
  }
  if (error.status !== undefined && error.status >= 500) {
    return { message: "The server ran into a problem. Try again in a moment.", fieldErrors: {}, code };
  }
  // Other 4xx: the API message is written for users.
  return { message: error.message, fieldErrors: {}, code };
}

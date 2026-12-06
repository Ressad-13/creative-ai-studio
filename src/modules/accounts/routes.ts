/**
 * URLs of the account pages, in one place.
 *
 * They live under /account/* because src/proxy.ts answers 404 for every
 * single-segment path that is not a module (coordinator-only file). If the
 * proxy later allows /sign-in, /sign-up, /account, /reset-password and
 * /verify-email, change these values and move the page folders accordingly.
 * The verification and reset emails sent by the backend must link to
 * `verifyEmail` and `resetPassword` with ?token=.
 */
export const accountRoutes = {
  signIn: "/account/sign-in",
  signUp: "/account/sign-up",
  settings: "/account/settings",
  resetPassword: "/account/reset-password",
  verifyEmail: "/account/verify-email",
} as const;

export function signInWithReturn(path: string): string {
  return `${accountRoutes.signIn}?next=${encodeURIComponent(path)}`;
}

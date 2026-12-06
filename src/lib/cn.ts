/** Joins class names, skipping falsy values. Avoids a dependency for a one-liner. */
export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

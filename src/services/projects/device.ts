/**
 * Short, non-identifying description of this device for the author_device
 * field of history operations, e.g. "Web · macOS". Only the platform family
 * is used: no browser version, user agent string or identifier.
 */
const platforms: [RegExp, string][] = [
  [/iphone|ipad|ipod/i, "iOS"],
  [/android/i, "Android"],
  [/mac/i, "macOS"],
  [/win/i, "Windows"],
  [/cros/i, "ChromeOS"],
  [/linux/i, "Linux"],
];

export function describeWebDevice(userAgent: string | undefined): string {
  const platform = userAgent ? platforms.find(([pattern]) => pattern.test(userAgent))?.[1] : undefined;
  return platform ? `Web · ${platform}` : "Web";
}

export function currentWebDevice(): string {
  return describeWebDevice(typeof navigator === "undefined" ? undefined : navigator.userAgent);
}

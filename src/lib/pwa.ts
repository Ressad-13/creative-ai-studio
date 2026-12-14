/** True on iPhone, iPod and iPad (iPadOS reports a Mac user agent: a touch screen tells them apart). */
export function isIosDevice(userAgent: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

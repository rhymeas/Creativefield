/** Whether this window can capture its own tab (youtube-capture.ts). */
type NavigatorLike = {mediaDevices?: {getDisplayMedia?: unknown}; userAgent?: string};

/**
 * Chromium/Edge are the only browsers that capture the current tab from a web
 * page (`preferCurrentTab`). Firefox and Safari expose getDisplayMedia but not
 * the self-tab capture this feature is built on, so they keep the poster draft.
 */
export function supportsTabCapture(nav?: NavigatorLike): boolean {
  const candidate = nav ?? (typeof navigator === "undefined" ? undefined : (navigator as NavigatorLike));
  if (!candidate?.mediaDevices || typeof candidate.mediaDevices.getDisplayMedia !== "function") return false;
  const userAgent = candidate.userAgent ?? "";
  // The desktop app has no share dialog: it keeps the poster draft too, and says so.
  if (/Electron\//.test(userAgent)) return false;
  return /(Chrome|Chromium|Edg)\//.test(userAgent) && !/OPR\//.test(userAgent);
}

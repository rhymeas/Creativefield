/* What a page in the app may ask the computer for. Electron grants every request unless it is told otherwise, and the
   node editor runs extension code from the person's ComfyUI. T3 Code decides permissions in its window setup too
   (MIT, github.com/pingdotgg/t3code, apps/desktop/src/window/DesktopWindow.ts); this list is stricter: everything
   not named here is refused. */

/** `who`: "app" the app's own page, "editor" the node editor, "other" anything else (an embedded video, say). */
export function allowed(permission, who, mediaTypes) {
  if (permission === "fullscreen") return true;
  if (who === "other") return false;
  if (permission === "clipboard-read" || permission === "clipboard-sanitized-write") return true;
  if (who !== "app") return false;
  if (permission === "persistent-storage") return true;
  // Recording a voice: the microphone only, never the camera.
  return permission === "media" && mediaTypes.length > 0 && mediaTypes.every((type) => type === "audio");
}

/** Answers both the request and the quiet check of one session. */
export function guardPermissions(session, who) {
  session.setPermissionRequestHandler((_contents, permission, callback, details) => callback(allowed(permission, who(details?.requestingUrl ?? ""), details?.mediaTypes ?? [])));
  session.setPermissionCheckHandler((_contents, permission, origin, details) => allowed(permission, who(details?.requestingUrl ?? origin), details?.mediaType ? [details.mediaType] : []));
}

/** The phone door's gate: what may pass before anything is routed. Deny by default. A request passes only
 *  with exactly this computer's address and door port as Host, and only as one of the lines below. Everything that is
 *  not public also needs a paired phone's cookie. */
import type { IncomingMessage } from "node:http";

export const PHONE_COOKIE = "cf_phone";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export type DoorRoute = { method: "GET" | "POST"; path: RegExp; open: boolean };
/** The whole door. `open` lines work before pairing; "/" then shows the Connect page instead of the app. */
export const DOOR_ROUTES: readonly DoorRoute[] = [
  { method: "GET", path: /^\/$/, open: true },
  { method: "GET", path: /^\/connect\.js$/, open: true },
  { method: "POST", path: /^\/pair$/, open: true },
  { method: "GET", path: /^\/assets\/[A-Za-z0-9_-][A-Za-z0-9._-]*$/, open: false },
  { method: "GET", path: /^\/icons\/[A-Za-z0-9_-][A-Za-z0-9._-]*$/, open: false },
  { method: "GET", path: /^\/api\/v1\/phone\/me$/, open: false },
  { method: "GET", path: new RegExp(`^/api/v1/workspaces/${UUID}/projects$`), open: false },
  { method: "GET", path: new RegExp(`^/api/v1/workspaces/${UUID}/assets$`), open: false },
  { method: "GET", path: new RegExp(`^/api/v1/workspaces/${UUID}/assets/${UUID}/content$`), open: false },
  { method: "GET", path: new RegExp(`^/api/v1/workspaces/${UUID}/runs$`), open: false },
];

/** Exactly one Host header, and exactly the door's own: another name for this address (DNS rebinding) is refused. */
export function hostAllowed(request: Pick<IncomingMessage, "headers" | "rawHeaders">, host: string): boolean {
  let count = 0;
  for (let i = 0; i < request.rawHeaders.length; i += 2) if (request.rawHeaders[i].toLowerCase() === "host") count++;
  return count === 1 && request.headers.host === host;
}
/** The line this request matches. The path is compared as sent: nothing encoded or rewritten can match. */
export function doorRoute(method: string | undefined, url: string | undefined): DoorRoute | undefined {
  const path = (url ?? "").split("?", 1)[0];
  if (path.includes("..")) return undefined;
  return DOOR_ROUTES.find(route => route.method === method && route.path.test(path));
}
export function phoneCookie(request: Pick<IncomingMessage, "headers">): string | undefined {
  for (const part of (request.headers.cookie ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === PHONE_COOKIE) return part.slice(at + 1).trim();
  }
  return undefined;
}

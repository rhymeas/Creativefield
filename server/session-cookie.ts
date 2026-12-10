import type {FastifyRequest} from "fastify";

/** The session cookie's name. Browsers share cookies across ports of one host, so two CreativeField copies on this
 *  computer (the app on :8787, a test copy or another checkout on :8789) kept replacing each other's `cf_session`
 *  and every request of the other answered "Session expired" (,). A single-person install names it
 *  per app port; a hosted server keeps the one name. The node editor runs in the same process and reads the same
 *  name. Set once when the app starts. */
let name = "cf_session";
const LEGACY = "cf_session";

export function useSessionCookieFor(config: {localSingleUser?: boolean; port: number}): void {
  name = config.localSingleUser ? `cf_session_${config.port}` : LEGACY;
}
export function sessionCookieName(): string { return name; }

/** This app's session token. A browser that still holds only the shared name from before keeps its session. */
export function sessionToken(request: FastifyRequest): string | undefined {
  const cookies = request.cookies ?? {};
  return cookies[name] ?? (name === LEGACY ? undefined : cookies[LEGACY]);
}

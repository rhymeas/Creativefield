/* Google and GitHub sign-in without a service in between. Offered only when the provider's client id and
   secret are both set. Rules:
   - the browser is bound by a random state in an HttpOnly cookie, the code by PKCE (S256); both work once, for ten minutes;
   - the provider's own id says who it is. An address counts only when the provider says it is verified;
   - an address typed at an email sign-up here proves nothing: it never links to a provider account, and it cannot
     lock its real owner out either. That person gets their own account and keeps the address as contact_email. */
import {createHash} from "node:crypto";
import type {Pool} from "pg";
import {GUEST_DOMAIN, HttpError, insertGuest, type Principal} from "./auth";
import {historyEvent} from "./account-profile";
import {OAUTH_PROVIDERS, type OAuthProvider} from "./accounts";
import {generateOpaqueToken, hashToken} from "./crypto";
import {transaction} from "./db";
import {count} from "./telemetry";
import {claimGuest} from "./native-accounts";

export const OAUTH_COOKIE = "cf_oauth_state";
export const OAUTH_MINUTES = 10;
const NAMES: Record<OAuthProvider, string> = {google: "Google", github: "GitHub"};
const PLACES = {
  google: {authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", scope: "openid email"},
  github: {authorize: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token", scope: "read:user user:email"},
} as const;

export function oauthClient(provider: OAuthProvider, env: NodeJS.ProcessEnv = process.env): {id: string; secret: string} | undefined {
  const id = env[`${provider.toUpperCase()}_OAUTH_CLIENT_ID`]?.trim(), secret = env[`${provider.toUpperCase()}_OAUTH_CLIENT_SECRET`]?.trim();
  return id && secret ? {id, secret} : undefined;
}
export const directProviders = () => OAUTH_PROVIDERS.filter(provider => oauthClient(provider));

type Pending = {provider: OAuthProvider; verifier: string; session?: string; until: number};
/** Sign-ins that left for the provider. Memory only: after a restart the person clicks once more. `session` is the hash
 *  of the guest's session, because its strict cookie is not sent when the provider sends the browser back. */
const pending = new Map<string, Pending>();
const redirectUri = (origin: string, provider: OAuthProvider) => `${origin}/api/v1/auth/account/callback/${provider}`;

export function startOAuth(provider: OAuthProvider, origin: string, session?: string): {state: string; url: string} {
  const client = oauthClient(provider);
  if (!client) throw new HttpError(404, "Unknown sign-in provider");
  const now = Date.now();
  for (const [key, item] of pending) if (item.until <= now) pending.delete(key);
  while (pending.size >= 5000) pending.delete(pending.keys().next().value!);
  const state = generateOpaqueToken(), verifier = generateOpaqueToken(48);
  pending.set(hashToken(state), {provider, verifier, session: session ? hashToken(session) : undefined, until: now + OAUTH_MINUTES * 60_000});
  const url = new URL(PLACES[provider].authorize);
  url.search = new URLSearchParams({client_id: client.id, redirect_uri: redirectUri(origin, provider), response_type: "code", scope: PLACES[provider].scope, state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", ...(provider === "google" ? {prompt: "select_account"} : {})}).toString();
  return {state, url: url.toString()};
}

/** The matching departure, once. State and cookie must be the same and belong to this provider. */
export function takeOAuth(provider: OAuthProvider, state: string, cookie: string | undefined): Pending {
  const key = hashToken(state), item = pending.get(key);
  if (!cookie || hashToken(cookie) !== key || !item || item.provider !== provider || item.until <= Date.now()) throw new HttpError(401, "This sign-in was started in another browser or took too long.");
  pending.delete(key);
  return item;
}

export type Identity = {provider: OAuthProvider; subject: string; email: string};
async function json(url: string, init: RequestInit): Promise<unknown> {
  let response: Response;
  try { response = await fetch(url, {...init, redirect: "error", signal: AbortSignal.timeout(15_000)}); }
  catch { throw new HttpError(503, "The sign-in service is not reachable. Try again in a moment."); }
  if (!response.ok) throw new HttpError(response.status >= 500 ? 503 : 401, "The sign-in service declined the request.");
  return response.json().catch(() => null);
}

export async function readIdentity(provider: OAuthProvider, code: string, verifier: string, origin: string): Promise<Identity> {
  const client = oauthClient(provider);
  if (!client) throw new HttpError(404, "Unknown sign-in provider");
  const grant = await json(PLACES[provider].token, {method: "POST", headers: {accept: "application/json", "content-type": "application/x-www-form-urlencoded"},
    body: new URLSearchParams({client_id: client.id, client_secret: client.secret, code, code_verifier: verifier, grant_type: "authorization_code", redirect_uri: redirectUri(origin, provider)}).toString()}) as {access_token?: unknown} | null;
  if (typeof grant?.access_token !== "string") throw new HttpError(401, "The sign-in service declined the request.");
  const headers = {authorization: `Bearer ${grant.access_token}`, accept: "application/json", "user-agent": "CreativeField"};
  let subject = "", email = "";
  if (provider === "google") {
    const me = await json("https://openidconnect.googleapis.com/v1/userinfo", {headers}) as {sub?: unknown; email?: unknown; email_verified?: unknown} | null;
    subject = typeof me?.sub === "string" ? me.sub : "";
    if (me?.email_verified === true && typeof me.email === "string") email = me.email;
  } else {
    const [me, addresses] = await Promise.all([json("https://api.github.com/user", {headers}), json("https://api.github.com/user/emails", {headers})]) as [{id?: unknown} | null, unknown];
    subject = Number.isSafeInteger(me?.id) ? String(me!.id) : "";
    const own = Array.isArray(addresses) ? addresses.find(a => a?.primary === true && a?.verified === true) : undefined;
    if (typeof own?.email === "string") email = own.email;
  }
  email = email.trim().toLowerCase();
  if (!subject || subject.length > 255) throw new HttpError(401, "The sign-in service declined the request.");
  if (!/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 254 || email.endsWith(GUEST_DOMAIN)) throw new HttpError(401, `Your ${NAMES[provider]} account has no confirmed email address.`);
  return {provider, subject, email};
}

/** Who this identity is here: its known account, or the guest that started the sign-in turned into a new account. */
export async function signInIdentity(pool: Pool, identity: Identity, session?: string): Promise<{user: Principal; created: boolean}> {
  return transaction(pool, async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`identity:${identity.provider}:${identity.subject}`]);
    const known = (await client.query("SELECT u.id,COALESCE(u.contact_email,u.email) AS email FROM user_identities i JOIN users u ON u.id=i.user_id WHERE i.provider=$1 AND i.subject=$2", [identity.provider, identity.subject])).rows[0];
    if (known) return {user: {...known, account: true}, created: false};
    const holder = (await client.query("SELECT id,email_verified_at IS NOT NULL AS verified FROM users WHERE email=$1 OR (contact_email=$1 AND email_verified_at IS NOT NULL) ORDER BY 2 DESC LIMIT 1", [identity.email])).rows[0];
    /* Somebody proved this address before, with another provider. The person asking proved it too, so telling them is fine; joining the two is not done silently. */
    if (holder?.verified) throw new HttpError(409, "You already have an account with this email. Sign in the way you did before.");
    const current = session ? (await client.query("SELECT u.id,u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.linked_at IS NULL AND u.email LIKE $2 FOR UPDATE OF u", [session, `%${GUEST_DOMAIN}`])).rows[0] as Principal | undefined : undefined;
    const guest = current ?? await insertGuest(client);
    const user = holder ? await claimGuest(client, guest, `${guest.id}@linked.creativefield`, true, identity.email) : await claimGuest(client, guest, identity.email, true);
    await client.query("INSERT INTO user_identities(provider,subject,user_id) VALUES($1,$2,$3)", [identity.provider, identity.subject, user.id]);
    await historyEvent(client, user.id, "linked");
    await count(client, "web", "signup", identity.provider);
    return {user, created: true};
  });
}

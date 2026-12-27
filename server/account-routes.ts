/* Sign-up, sign-in, recovery and provider returns of a hosted site (GUEST_PER_BROWSER=1). Email accounts live in the
   app's own database (native-accounts.ts); Supabase (accounts.ts) takes over new ones where an operator configured it.
   Every way in ends in openSession: the old session goes, a new one starts. */
import type {FastifyInstance, FastifyReply, FastifyRequest} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import type {ServerConfig} from "./config";
import {HttpError, principal, type Principal} from "./auth";
import {historyEvent} from "./account-profile";
import {STATE_COOKIE, enabledProviders, linkAccount, OAUTH_PROVIDERS, oauthUrl, passwordAuth, replacePassword, sendEmailLink, supabaseAuthConfig, verifySupabaseToken, type OAuthProvider} from "./accounts";
import {clientAddress} from "./client-address";
import {generateOpaqueToken, hashToken} from "./crypto";
import {transaction} from "./db";
import {endKeysOf, endSession} from "./guest-cleanup";
import {accountMode, checkSignIn, nativeAccounts, recover, signUp, wrongSignIn} from "./native-accounts";
import {OAUTH_COOKIE, OAUTH_MINUTES, directProviders, readIdentity, signInIdentity, startOAuth, takeOAuth} from "./oauth-direct";
import {otherAuthRules, signInRules, signUpRules, type RateLimiter} from "./rate-limit";
import {count} from "./telemetry";
import {attachSharedGpu} from "./shared-gpu";
import {sessionCookieName, sessionToken} from "./session-cookie";

export const accountEmail = z.string().trim().toLowerCase().max(254).pipe(z.email());
const typedPassword = z.string().min(1).max(256);
const cookiePath = "/api/v1/auth/account";
const isLoopbackHost = (hostname: string) => hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";

/** When a browser starts OAuth on an alias host (such as the apex domain instead of www), redirect to
 *  PUBLIC_ORIGIN before setting a host-only state cookie so the callback arrives on the same host. */
export function canonicalOAuthRedirect(requestHost: string | undefined, requestUrl: string, publicOrigin: string): string | undefined {
  if (!requestHost || !requestUrl.startsWith("/") || requestUrl.startsWith("//") || requestUrl.startsWith("/\\")) return undefined;
  let canonical: URL, incoming: URL;
  try {
    canonical = new URL(publicOrigin);
    if (canonical.protocol !== "https:" || isLoopbackHost(canonical.hostname.toLowerCase())) return undefined;
    incoming = new URL(`https://${requestHost.trim()}`);
  } catch {
    return undefined;
  }
  if (incoming.username || incoming.password || incoming.pathname !== "/" || incoming.search || incoming.hash) return undefined;
  if (isLoopbackHost(incoming.hostname.toLowerCase())) return undefined;
  if (incoming.host.toLowerCase() === canonical.host.toLowerCase()) return undefined;
  try {
    const target = new URL(requestUrl, canonical.origin);
    return target.origin === canonical.origin ? target.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Ends the browser's session and starts a new one for this account, so a session id from before never carries over. */
export async function openSession(pool: Pool, config: ServerConfig, request: FastifyRequest, reply: FastifyReply, userId: string, event?: string): Promise<void> {
  const token = generateOpaqueToken(), old = sessionToken(request);
  const before = await transaction(pool, async client => {
    const ended = old ? (await client.query("DELETE FROM sessions WHERE token_hash=$1 RETURNING user_id", [hashToken(old)])).rows[0] : undefined;
    await client.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+($3 * interval '1 hour'))", [hashToken(token), userId, config.sessionTtlHours]);
    if (event) await historyEvent(client, userId, event);
    return ended?.user_id as string | undefined;
  });
  if (before && before !== userId) await endKeysOf(pool, before);
  await attachSharedGpu(userId);
  reply.setCookie(sessionCookieName(), token, {path: "/", httpOnly: true, sameSite: "lax", secure: config.cookieSecure, maxAge: config.sessionTtlHours * 3600});
}

export function accountRoutes(app: FastifyInstance, pool: Pool, config: ServerConfig, limits: RateLimiter) {
  const origin = config.publicOrigin.replace(/\/+$/, "");
  const throttle = (request: FastifyRequest) => limits.take(otherAuthRules(clientAddress(request)));
  const mode = () => { const found = accountMode(); if (!found) throw new HttpError(404, "Accounts are not set up here"); return found; };
  const supabase = () => { const settings = supabaseAuthConfig(); if (!settings) throw new HttpError(404, "Accounts are not set up here"); return settings; };
  const answer = (user: Principal, extra: Record<string, unknown> = {}) => ({id: user.id, email: user.email, account: true, ...extra});

  /* A redirect back here only counts in the browser that left from here: its state must match this cookie. */
  function startRedirect(reply: FastifyReply, recovery = false) {
    const state = generateOpaqueToken();
    reply.setCookie(STATE_COOKIE, (recovery ? "reset." : "login.") + state, {path: cookiePath, httpOnly: true, sameSite: "lax", secure: config.cookieSecure, maxAge: 3 * 24 * 3600});
    return `${origin}/?cf_state=${encodeURIComponent(state)}`;
  }
  async function signInSupabase(request: FastifyRequest, reply: FastifyReply, accessToken: string, newPassword?: string) {
    const verified = await verifySupabaseToken(supabase(), accessToken);
    const current = await principal(pool, request).catch(() => undefined);
    if (newPassword) await replacePassword(supabase(), accessToken, newPassword);
    const {user, event} = await transaction(pool, async client => {
      const linked = await linkAccount(client, current, verified), claimed = !current?.account && current?.id === linked.id;
      if (claimed) { await client.query("UPDATE users SET email_verified_at=now() WHERE id=$1", [linked.id]); await count(client, "web", "signup", "supabase"); }
      if (newPassword || claimed) await client.query("DELETE FROM sessions WHERE user_id=$1", [linked.id]);
      return {user: linked, event: newPassword ? "recovered" : claimed ? "linked" : "signed_in"};
    });
    if (newPassword) await endKeysOf(pool, user.id);
    await openSession(pool, config, request, reply, user.id, event);
    return answer(user);
  }

  app.post("/api/v1/auth/account", async (request, reply) => {
    const provider = mode();
    const input = z.object({mode: z.enum(["signup", "signin"]), email: accountEmail, password: typedPassword}).strict().parse(request.body);
    const address = clientAddress(request);
    if (input.mode === "signup") {
      limits.take(signUpRules(address), "Too many new accounts from your connection. Try again in an hour.");
      if (provider === "supabase") {
        if (input.password.length < 8) throw new HttpError(400, "Use at least 8 characters.");
        const result = await passwordAuth(supabase(), "signup", input.email, input.password, startRedirect(reply));
        return result.accessToken ? signInSupabase(request, reply, result.accessToken) : {confirm: true};
      }
      const {user, recoveryCode} = await signUp(pool, await principal(pool, request).catch(() => undefined), input.email, input.password);
      await openSession(pool, config, request, reply, user.id);
      return answer(user, {recoveryCode});
    }
    const undo = limits.take(signInRules(address, input.email));
    const own = nativeAccounts() ? await checkSignIn(pool, input.email, input.password) : undefined;
    if (own) { undo(); await openSession(pool, config, request, reply, own.id, "signed_in"); return answer(own); }
    if (provider !== "supabase") throw wrongSignIn();
    const result = await passwordAuth(supabase(), "signin", input.email, input.password, startRedirect(reply));
    if (!result.accessToken) return {confirm: true};
    undo();
    return signInSupabase(request, reply, result.accessToken);
  });
  /* The recovery code shown at sign-up, in place of a reset mail. */
  app.post("/api/v1/auth/account/recover", async (request, reply) => {
    if (!nativeAccounts()) throw new HttpError(404, "Accounts are not set up here");
    const input = z.object({email: accountEmail, code: z.string().min(1).max(64), newPassword: typedPassword}).strict().parse(request.body);
    const undo = limits.take(signInRules(clientAddress(request), input.email));
    const {user, recoveryCode} = await recover(pool, input.email, input.code, input.newPassword);
    await endKeysOf(pool, user.id);
    undo();
    await openSession(pool, config, request, reply, user.id);
    return answer(user, {recoveryCode});
  });
  app.get("/api/v1/auth/account/providers", async () => {
    const found = mode();
    return {providers: found === "supabase" ? enabledProviders() : directProviders(), email: found};
  });
  app.post("/api/v1/auth/account/link", async (request, reply) => {
    throttle(request);
    const input = z.object({mode: z.enum(["magic", "recovery"]), email: accountEmail}).strict().parse(request.body);
    await sendEmailLink(supabase(), input.mode, input.email, startRedirect(reply, input.mode === "recovery"));
    return {confirm: true};
  });
  app.post("/api/v1/auth/account/token", async (request, reply) => {
    throttle(request);
    const input = z.object({accessToken: z.string().min(1).max(4096), state: z.string().min(1).max(128), newPassword: z.string().min(8).max(256).optional()}).strict().parse(request.body);
    const expected = request.cookies[STATE_COOKIE];
    if (!expected || expected !== (input.newPassword ? "reset." : "login.") + input.state) throw new HttpError(401, "This sign-in link was started in another browser. Sign in here again.");
    reply.clearCookie(STATE_COOKIE, {path: cookiePath});
    return signInSupabase(request, reply, input.accessToken, input.newPassword);
  });
  app.get("/api/v1/auth/account/oauth/:provider", async (request, reply) => {
    const provider = (request.params as {provider: string}).provider as OAuthProvider;
    const activeMode = mode();
    const allowed = activeMode === "supabase" ? enabledProviders() : directProviders();
    if (!allowed.includes(provider)) throw new HttpError(404, "Unknown sign-in provider");
    const canonical = canonicalOAuthRedirect(request.headers.host, request.url, origin);
    if (canonical) return reply.redirect(canonical);
    throttle(request);
    if (activeMode === "supabase") {
      return reply.redirect(oauthUrl(supabase(), provider, startRedirect(reply)));
    }
    const {state, url} = startOAuth(provider, origin, sessionToken(request));
    reply.setCookie(OAUTH_COOKIE, state, {path: cookiePath, httpOnly: true, sameSite: "lax", secure: config.cookieSecure, maxAge: OAUTH_MINUTES * 60});
    return reply.redirect(url);
  });
  /* The provider sends the browser back here. Whatever happens, the person lands in the studio with one plain sentence. */
  app.get("/api/v1/auth/account/callback/:provider", async (request, reply) => {
    const provider = (request.params as {provider: string}).provider as OAuthProvider;
    const back = (result?: string) => reply.redirect(`${origin}/${result ? `?signin=${result}` : ""}#make`);
    if (!OAUTH_PROVIDERS.includes(provider) || accountMode() !== "native") throw new HttpError(404, "Unknown sign-in provider");
    throttle(request);
    const cookie = request.cookies[OAUTH_COOKIE];
    reply.clearCookie(OAUTH_COOKIE, {path: cookiePath});
    try {
      const query = z.object({code: z.string().min(1).max(2048), state: z.string().min(1).max(128)}).safeParse(request.query);
      if (!query.success) return back("cancelled");
      const left = takeOAuth(provider, query.data.state, cookie);
      const identity = await readIdentity(provider, query.data.code, left.verifier, origin);
      const {user, created} = await signInIdentity(pool, identity, left.session);
      /* The guest that left is over when it became this account, or stays a guest nobody opens and is swept after a day.
         Its session is named here because the browser does not send a Strict cookie on the way back from the provider. */
      await openSession(pool, config, request, reply, user.id, created ? undefined : "signed_in");
      await endSession(pool, left.session, user.id);
      return back();
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(`[accounts] ${provider} sign-in failed: ${(error as Error).message}`);
      return back(error instanceof HttpError && error.statusCode === 409 ? "taken" : "failed");
    }
  });
}

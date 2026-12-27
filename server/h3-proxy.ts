import type {IncomingHttpHeaders} from "node:http";
import type {FastifyInstance, FastifyReply, FastifyRequest} from "fastify";
import proxy from "@fastify/http-proxy";
import type {Pool} from "pg";
import type {ClientOptions} from "ws";
import {HttpError, member} from "./auth";
import {hashToken} from "./crypto";
import {forgetH3Worker,h3WorkerFor} from "./h3-editor";
import {sendEditorProblem,wantsPage} from "./static-page";
import {sessionToken} from "./session-cookie";

type H3Request = FastifyRequest & {h3Origin?: string};
const WORKSPACE_PATH = /^\/h3-editor\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/.*)?$/i;
const PROXY_AUTH_TTL_MS = 60_000;
const PROXY_AUTH_RETRY_MS = 150;
const PROXY_AUTH_MAX = 512;
const proxyAuthCaches = new WeakMap<Pool, Map<string, {until: number; origin: string}>>();

function proxyCacheFor(pool: Pool) {
  let cache = proxyAuthCaches.get(pool);
  if (!cache) { cache = new Map(); proxyAuthCaches.set(pool, cache); }
  return cache;
}

export function clearH3ProxyAuthCache(pool?: Pool, origin?: string) {
  if (!pool) return;
  const cache = proxyAuthCaches.get(pool);
  if (!cache) return;
  if (!origin) { cache.clear(); return; }
  for (const [k, v] of cache) if (v.origin === origin) cache.delete(k);
}

async function checkMembership(pool: Pool, request: FastifyRequest, workspaceId: string, retryDelayMs = PROXY_AUTH_RETRY_MS) {
  try {
    return await member(pool, request, workspaceId);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (retryDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    return await member(pool, request, workspaceId);
  }
}

export async function resolveProxyWorker(
  pool: Pool,
  request: FastifyRequest,
  workspaceId: string,
  lookupWorker: (pool: Pool, workspaceId: string) => Promise<string> = h3WorkerFor,
  retryDelayMs = PROXY_AUTH_RETRY_MS,
): Promise<string> {
  const token = sessionToken(request);
  const key = token ? `${hashToken(token)}:${workspaceId}` : "";
  const cache = proxyCacheFor(pool);
  const now = Date.now();
  if (key) {
    const hit = cache.get(key);
    if (hit && now < hit.until) return hit.origin;
  }
  await checkMembership(pool, request, workspaceId, retryDelayMs);
  const origin = await lookupWorker(pool, workspaceId);
  if (key) {
    if (cache.size >= PROXY_AUTH_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, {until: now + PROXY_AUTH_TTL_MS, origin});
  }
  return origin;
}

/**
 * The H3 Editor page and its API under the application origin, so the Film Studio iframe does not
 * depend on the worker's cross-origin URL. The page is served under
 * /h3-editor/<workspaceId>/h3take/editor; its assets, /view media and /ws socket follow the same
 * prefix (the editor computes it from location.pathname), and every request is authorized by the
 * current workspace membership. The worker origin is selected per request, never cached globally.
 */
export async function h3EditorProxyRoutes(app: FastifyInstance, pool: Pool, publicOrigin: string) {
  function forwardHeaders(headers: IncomingHttpHeaders, origin?: string) {
    if (origin) headers.origin = origin;
    delete headers.cookie;
    delete headers.authorization;
    return headers;
  }

  async function editorPage(request: FastifyRequest, reply: FastifyReply) {
    const {workspaceId} = request.params as {workspaceId: string};
    if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) throw new HttpError(400, "Unknown workspace");
    const origin = await resolveProxyWorker(pool, request, workspaceId);
    const response = await fetch(`${origin}/h3take/editor`, {headers: {accept: "text/html"}, signal: AbortSignal.timeout(15_000)});
    if (!response.ok) throw new HttpError(502, "The H3 Editor page is not available");
    const prefix = `/h3-editor/${workspaceId}`;
    /* The upstream page hard-codes /h3take/editor-files/... absolute asset URLs; move them under
       the workspace prefix. The editor's own JS builds the same prefix for API, media and socket. */
    const html = (await response.text()).replace(/="\/h3take\//g, `="${prefix}/h3take/`);
    return reply.header("Cache-Control", "no-store")
      .header("X-Content-Type-Options", "nosniff")
      .type("text/html; charset=utf-8")
      .send(html);
  }
  app.get("/h3-editor/:workspaceId/h3take/editor", async (request, reply) => {
    try {
      return await editorPage(request, reply);
    } catch (error) {
      if (!wantsPage(request)) throw error;
      return sendEditorProblem(reply, error instanceof HttpError ? error.statusCode : 502, publicOrigin, error instanceof HttpError ? undefined : (error as Error).message);
    }
  });

  const wsOptions: ClientOptions & {rewriteRequestHeaders: (headers: IncomingHttpHeaders, request: FastifyRequest) => IncomingHttpHeaders} = {
    rewriteRequestHeaders(_headers, request) {
      return {origin: (request as H3Request).h3Origin};
    },
  };
  await app.register(async scope => {
    forwardMultipart(scope);
    await scope.register(proxy, {
      prefix: "/h3-editor/:workspaceId",
      rewritePrefix: "/",
      upstream: "",
      websocket: true,
      preHandler(request, reply, done) {
        void (async () => {
          try {
            const path = (request.raw.url ?? "").split("?", 1)[0];
            const workspaceId = WORKSPACE_PATH.exec(path)?.[1];
            if (!workspaceId) throw new HttpError(401, "Open the H3 Editor from a workspace");
            if (request.headers.upgrade?.toLowerCase() === "websocket" && request.headers.origin !== publicOrigin)
              throw new HttpError(403, "WebSocket origin is not allowed");
            (request as H3Request).h3Origin = await resolveProxyWorker(pool, request, workspaceId);
            done();
          } catch (error) {
            if (wantsPage(request)) return sendEditorProblem(reply, error instanceof HttpError ? error.statusCode : 502, publicOrigin);
            if (error instanceof HttpError) return reply.code(error.statusCode).send({error: error.message});
            return reply.code(502).send({error: "The H3 Editor is not reachable"});
          }
        })();
      },
      replyOptions: {
        getUpstream(request) {
          const origin = (request as H3Request).h3Origin;
          if (!origin) throw new HttpError(503, "No authorized H3 worker");
          return origin;
        },
        rewriteRequestHeaders(request, headers) {
          return forwardHeaders(headers, (request as H3Request).h3Origin);
        },
        rewriteHeaders(headers, request) {
          delete headers["set-cookie"];
          return {...headers, "x-content-type-options": "nosniff", ...(request && h3Revalidated(request) ? {"cache-control": "private, no-cache"} : {})};
        },
        onError(reply, {error}) {
          const origin = (reply.request as H3Request).h3Origin;
          forgetH3Worker(origin);
          clearH3ProxyAuthCache(pool, origin);
          if (wantsPage(reply.request)) { void sendEditorProblem(reply as unknown as FastifyReply, 502, publicOrigin, (error as Error).message); return; }
          void reply.code(502).send({error: "The H3 Editor is not reachable", detail: (error as Error).message});
        },
      },
      wsClientOptions: wsOptions,
    });
  });
}

/* Media and the editor's own files may be kept by the browser and checked again by their ETag (a 304 instead of the
   bytes). The app answers everything else no-store; before this, every Film Studio open downloaded all ~400 thumbnails
   and strips again. The editor's API answers stay no-store. */
export function h3Revalidated(request: {method: string; url: string}) {
  if (request.method !== "GET") return false;
  const path = request.url.split("?", 1)[0].replace(/^\/h3-editor\/[^/]+/, "");
  return path === "/view" || path === "/h3take/api/thumb" || path.startsWith("/h3take/editor-files/");
}

/* The app reads uploads itself (@fastify/multipart), whose parser leaves a multipart body unread; the proxy then sent
   the editor an empty body, and every upload from the Film Studio (Add sound, voice, video import, cast picture)
   failed with "Could not find starting boundary". Inside the proxy's scope the body goes through as the raw stream. */
export function forwardMultipart(scope: FastifyInstance) {
  scope.removeContentTypeParser("multipart/form-data");
  scope.addContentTypeParser("multipart/form-data", (_request, payload, done) => done(null, payload));
}

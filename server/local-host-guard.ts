/** DNS rebinding: the local single-user studio signs in whoever reaches it, so it answers only to its own names.
 *  Another website can point a name of its own at 127.0.0.1; the browser then sends that name as Host, and here it is
 *  refused before anything is routed. A loopback name cannot be pointed anywhere else, so any port passes as Host
 *  (the Vite dev server forwards its own); the port counts on Origin. A hosted or team server is not touched. */
import type { FastifyInstance } from "fastify";
import { isIP } from "node:net";
import type { ServerConfig } from "./config";
import { sendPage, wantsPage } from "./static-page";

const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"];
type Guarded = Pick<ServerConfig, "localSingleUser" | "guestPerBrowser" | "publicOrigin" | "host" | "port">;

/** `origin` and `port` are this listener's own: the app's, or the node editor's one port up. */
export function localHostGuard(app: FastifyInstance, config: Guarded, origin = config.publicOrigin, port = config.port) {
  if (!config.localSingleUser || config.guestPerBrowser) return;
  const configured = new URL(origin).host;
  /* HOST set to something else than this computer means the person opened the studio to their network. */
  const bound = (config.host ?? "127.0.0.1").toLowerCase().replace(/^\[|\]$/g, "");
  const hostAllowed = (host: string) => {
    const match = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/.exec(host);
    if (!match) return false;
    const [, name, at = "80"] = match;
    if (LOOPBACK.includes(name) || host === configured) return true;
    const address = name.replace(/^\[|\]$/g, "");
    if (Number(at) !== port || !isIP(address)) return false;
    /* Every address of this computer: any address, but never a name, which is what rebinding needs. */
    return bound === "0.0.0.0" || bound === "::" || address === bound;
  };
  app.addHook("onRequest", async (request, reply) => {
    const host = (request.headers.host ?? "").toLowerCase(), from = request.headers.origin;
    if (!hostAllowed(host)) {
      /* A person gets a sentence with the app's own address (never the node editor's port); a program keeps JSON. */
      if (wantsPage(request) && !request.url.startsWith("/api/"))
        return sendPage(reply, 403, { tone: "needs", title: "Address not allowed", text: `This address is not allowed to open CreativeField. Use http://127.0.0.1:${config.port}.` });
      return reply.code(403).send({ error: "Open CreativeField at its own address on this computer." });
    }
    if (["GET", "HEAD", "OPTIONS"].includes(request.method) || from === undefined) return;
    if (from !== origin && from !== `http://${host}` && !LOOPBACK.some(name => from === `http://${name}:${port}`))
      return reply.code(403).send({ error: "Request origin is not allowed" });
  });
}

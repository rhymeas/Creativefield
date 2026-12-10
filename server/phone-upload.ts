/** Upload from phone (canvas, rule 81): the studio stays on 127.0.0.1. Asking for a phone link starts a second, tiny
 *  listener on the computer's local network address that only knows /u/<token>: a page to pick pictures or clips, and
 *  the upload itself. A link is random, lasts 15 minutes, takes at most 30 files and is bound to the person, workspace
 *  and project that asked for it. Each upload is handed to the studio's own asset route (same checks, storage and
 *  de-duplication) as that person, through a server session made for the link alone and deleted when it ends (never
 *  the person's own login). Only the local single-user studio offers it, never a hosted server; the canvas polls the link and places what arrived. When no link is alive, the
 *  listener closes again, so nothing listens on the network unless a link is open. */
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { member, HttpError } from "./auth";
import { generateOpaqueToken, hashToken } from "./crypto";
import type { ServerConfig } from "./config";
import { sessionCookieName } from "./session-cookie";

const TTL_MS = 15 * 60_000, MAX_FILES = 30, SWEEP_MS = 30_000;
/** `session` is the link's own short-lived server session (made for the link, deleted when it ends), never the person's login. */
type Link = { token: string; workspaceId: string; projectId: string; userId: string; session: string; expires: number; received: Array<{ id: string; mediaType: string }>; uploads: number };

/** The computer's private IPv4 address on the local network (192.168/16, 10/8, 172.16/12), if it has one. */
export function lanAddress(interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces()): string | undefined {
  const all = Object.values(interfaces).flat().filter((entry): entry is NonNullable<typeof entry> => !!entry && entry.family === "IPv4" && !entry.internal);
  return all.map(entry => entry.address).find(address => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address));
}
export const newLinkToken = () => randomBytes(24).toString("base64url");
/** A path on the phone listener names one link: /u/<32 url-safe characters>; anything else is not served. */
export function linkFromPath(path: string): string | undefined { return /^\/u\/([A-Za-z0-9_-]{32})$/.exec(path)?.[1]; }

/* The phone's page stands outside the React app (no design-system runtime on the phone); its colours mirror the tokens. */
const page = (_token: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>CreativeField upload</title><style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;gap:20px;padding:28px 20px calc(28px + env(safe-area-inset-bottom));background:#0f1113;color:#f7f7f8;font:16px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
.brand{font-weight:800;font-size:15px;letter-spacing:-.01em;color:#f7f7f8}.brand b{color:#2fa8ff}
h1{font-size:24px;line-height:1.2;margin:0;font-weight:700}p{margin:0;color:#9a9b9d;font-size:15px}
.pick{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;min-height:168px;padding:24px;border-radius:22px;background:#1a1d21;box-shadow:inset 0 0 0 1px #2a2e33;text-align:center;cursor:pointer}
.pick:active{transform:scale(.99)}.pick .icon{display:grid;place-items:center;width:52px;height:52px;border-radius:999px;background:#2fa8ff;color:#0f1113;font-size:28px;font-weight:700}
.pick strong{font-size:17px}.pick span{font-size:13px;color:#9a9b9d}
input{display:none}
#log{display:flex;flex-direction:column;gap:8px}
.row{display:flex;align-items:center;gap:12px;padding:8px;border-radius:16px;background:#1a1d21}
.thumb{flex:none;width:48px;height:48px;border-radius:10px;object-fit:cover;background:#24282d}
.name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px}
.chip{flex:none;padding:6px 10px;border-radius:999px;font-size:12px;background:#24282d;color:#9a9b9d}
.chip.ok{background:rgba(47,168,255,.16);color:#2fa8ff}.chip.no{background:rgba(255,184,77,.14);color:#ffb84d}
.done{display:none;align-items:center;gap:12px;padding:14px 16px;border-radius:16px;background:rgba(47,168,255,.12);color:#cfe9ff;font-size:15px}
.done.show{display:flex}.done i{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:999px;background:#2fa8ff;color:#0f1113;font-style:normal;font-weight:700}
</style></head><body>
<div class="brand">Creative<b>Field</b></div>
<div><h1>Add to your board</h1><p>Pictures and clips you pick land on the canvas on your computer.</p></div>
<label class="pick"><span class="icon">+</span><strong>Choose pictures or clips</strong><span>From your camera roll or files</span><input id="f" type="file" accept="image/*,video/*" multiple></label>
<div class="done" id="done"><i>&#10003;</i><span id="doneText">On your board</span></div>
<div id="log"></div>
<script>const log=document.getElementById("log"),done=document.getElementById("done"),doneText=document.getElementById("doneText");let sent=0;
document.getElementById("f").addEventListener("change",async e=>{done.classList.remove("show");
for(const file of e.target.files){const row=document.createElement("div");row.className="row";
const thumb=document.createElement(file.type.startsWith("image/")?"img":"div");thumb.className="thumb";if(thumb.tagName==="IMG")thumb.src=URL.createObjectURL(file);
const name=document.createElement("span");name.className="name";name.textContent=file.name;const chip=document.createElement("span");chip.className="chip";chip.textContent="Sending";
row.append(thumb,name,chip);log.prepend(row);const form=new FormData();form.append("file",file);
try{const r=await fetch(location.pathname,{method:"POST",body:form});const j=await r.json().catch(()=>({}));
if(r.ok){chip.textContent="On your board";chip.className="chip ok";sent++;}else{chip.textContent=j.error||"Not sent";chip.className="chip no";}}
catch{chip.textContent="Not sent, check the Wi-Fi";chip.className="chip no";}}
e.target.value="";if(sent){doneText.textContent=sent===1?"1 file is on your board":sent+" files are on your board";done.classList.add("show");}});</script></body></html>`;

export async function phoneUploadRoutes(app: FastifyInstance, pool: Pool, config: ServerConfig) {
  const links = new Map<string, Link>();
  let listener: Server | undefined, port = 0;
  const alive = (link: Link | undefined) => !!link && link.expires > Date.now();
  /* Ending a link deletes its session too; the listener closes when no link is left. */
  const end = (token: string) => {
    const link = links.get(token);if (!link) return;
    links.delete(token);
    void pool.query("DELETE FROM sessions WHERE token_hash=$1", [hashToken(link.session)]).catch(() => {});
    if (!links.size && listener) { listener.close(); listener = undefined; }
  };
  const sweep = setInterval(() => { for (const [token, link] of links) if (!alive(link)) end(token); }, SWEEP_MS);
  sweep.unref();
  app.addHook("onClose", async () => { clearInterval(sweep); for (const token of [...links.keys()]) end(token); listener?.close(); });

  const send = (res: ServerResponse, status: number, body: string, type = "application/json") => {
    res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
    res.end(body);
  };
  async function serve(req: IncomingMessage, res: ServerResponse) {
    const token = linkFromPath(new URL(req.url ?? "/", "http://phone").pathname), link = token ? links.get(token) : undefined;
    if (!token || !alive(link)) return send(res, 410, JSON.stringify({ error: "This link has ended. Make a new one on the canvas." }));
    if (req.method === "GET") return send(res, 200, page(token), "text/html; charset=utf-8");
    if (req.method !== "POST") return send(res, 405, JSON.stringify({ error: "Not allowed" }));
    if (link!.uploads >= MAX_FILES) return send(res, 429, JSON.stringify({ error: "This link has taken its 30 files. Make a new one." }));
    if (!/^multipart\/form-data;/i.test(req.headers["content-type"] ?? "")) return send(res, 415, JSON.stringify({ error: "Send a picture or a clip" }));
    const chunks: Buffer[] = [];let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > config.maxUploadBytes + 64 * 1024) { req.destroy(); return; } chunks.push(chunk as Buffer); }
    link!.uploads++;
    /* The studio's own upload route checks, stores and de-duplicates the file, as the person who opened the link. */
    const answer = await app.inject({ method: "POST", url: `/api/v1/workspaces/${link!.workspaceId}/assets?projectId=${link!.projectId}`, payload: Buffer.concat(chunks),
      headers: { "content-type": req.headers["content-type"]!, cookie: `${sessionCookieName()}=${link!.session}`, origin: config.publicOrigin } });
    if (answer.statusCode >= 300) return send(res, answer.statusCode, JSON.stringify({ error: answer.json<{ error?: string }>()?.error ?? "Not stored" }));
    const asset = answer.json<{ id: string; media_type: string }>();
    if (!link!.received.some(item => item.id === asset.id)) link!.received.push({ id: asset.id, mediaType: asset.media_type });
    send(res, 200, JSON.stringify({ ok: true }));
  }
  async function listen(address: string) {
    if (listener) return;
    const server = createServer((req, res) => { void serve(req, res).catch(() => { if (!res.headersSent) send(res, 500, JSON.stringify({ error: "Not stored" })); }); });
    await new Promise<void>((ok, fail) => { server.once("error", fail); server.listen((config.phoneUploadPort ?? 8790), address, () => ok()); });
    listener = server; port = (server.address() as { port: number }).port;
  }

  const scope = z.object({ workspaceId: z.uuid() });
  app.post("/api/v1/workspaces/:workspaceId/phone-upload", async request => {
    /* Only the local single-user studio opens a door on its own network; a hosted server (guests, a public origin) never does. */
    if (!config.localSingleUser || config.guestPerBrowser) throw new HttpError(404, "Upload from phone works in the local studio only.");
    const { workspaceId } = scope.parse(request.params), user = await member(pool, request, workspaceId, "creator");
    const body = z.object({ projectId: z.uuid() }).strict().parse(request.body);
    if (!(await pool.query("SELECT id FROM projects WHERE workspace_id=$1 AND id=$2", [workspaceId, body.projectId])).rowCount) throw new HttpError(404, "Project not found");
    const address = lanAddress();
    if (!address) throw new HttpError(409, "This computer is not on a local network, so a phone cannot reach it.");
    try { await listen(address); } catch { throw new HttpError(409, `The phone link could not open port ${(config.phoneUploadPort ?? 8790)}. Close the program using it or set PHONE_UPLOAD_PORT.`); }
    const token = newLinkToken(), expires = Date.now() + TTL_MS, session = generateOpaqueToken();
    await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)", [hashToken(session), user.id, new Date(expires)]);
    links.set(token, { token, workspaceId, projectId: body.projectId, userId: user.id, session, expires, received: [], uploads: 0 });
    return { token, url: `http://${address}:${port}/u/${token}`, expiresAt: new Date(expires).toISOString() };
  });
  const own = (request: { params: unknown }, userId: string) => {
    const { workspaceId, token } = z.object({ workspaceId: z.uuid(), token: z.string().regex(/^[A-Za-z0-9_-]{32}$/) }).parse(request.params);
    const link = links.get(token);
    if (!link || link.workspaceId !== workspaceId || link.userId !== userId) throw new HttpError(404, "Link not found");
    return link;
  };
  app.get("/api/v1/workspaces/:workspaceId/phone-upload/:token", async request => {
    const user = await member(pool, request, scope.parse({ workspaceId: (request.params as { workspaceId: string }).workspaceId }).workspaceId, "creator");
    const link = own(request, user.id);
    return { received: link.received, expiresAt: new Date(link.expires).toISOString(), ended: !alive(link) };
  });
  app.delete("/api/v1/workspaces/:workspaceId/phone-upload/:token", async request => {
    const user = await member(pool, request, scope.parse({ workspaceId: (request.params as { workspaceId: string }).workspaceId }).workspaceId, "creator");
    end(own(request, user.id).token);
    return { ended: true };
  });
}

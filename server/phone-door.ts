/** Use on my phone ( slice 2, DOC-4534): the studio stays on 127.0.0.1. When the person turns this on in
 *  Settings on the computer itself, a second listener opens on the home network address and its own port. It is not
 *  the studio's server and never forwards to it: it has its own gate (phone-door-gate.ts), its own cookie and only
 *  read routes (phone-door-read.ts), so a phone can never become the local admin. Off closes it and ends every phone.
 *
 *  States (the computer): off -> on/listening <-> on/no network, on/another network or on/network not recognised (all
 *  retried; on again takes a new network, never one whose router cannot be read) · code: none -> waiting -> paired | expired,
 *  each left by "new code", off, or another workspace or person turning it on; an address that sent too many wrong codes is shut out alone. A phone: scan -> Connect -> paired -> removed, idle 30 days, or the
 *  computer's address changed (scan again). */
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import type { Pool } from "pg";
import { z, ZodError } from "zod";
import { HttpError, member } from "./auth";
import type { ServerConfig } from "./config";
import { doorRoute, hostAllowed, PHONE_COOKIE, phoneCookie } from "./phone-door-gate";
import { APP_POLICY, CONNECT_POLICY, CONNECT_SCRIPT, connectPage, phoneAppPage } from "./phone-door-pages";
import { phoneReadRoutes } from "./phone-door-read";
import { addDevice, DEVICE_IDLE_DAYS, deviceFor, doorOwner, listDevices, PairingCode, removeDevice, turnDoorOff, turnDoorOn, type ClaimResult, type Device, type DoorOwner } from "./phone-door-store";
import { lanNetwork, recognised, sameNetwork, type Network } from "./lan-address";
import type { DiskStore } from "./storage";

export const PHONE_DOOR_PORT = 8791;
/** A taken port is not the person's problem: the first free one of this many is used, 8791 to 8799. */
export const PHONE_DOOR_PORTS = 9;
/* EACCES: Windows keeps ranges of ports to itself and answers this for them. */
const TAKEN = new Set(["EADDRINUSE", "EACCES"]);
async function listenOnFreePort(server: Server, first: number, at: string) {
  const last = first && Math.min(first + PHONE_DOOR_PORTS - 1, 65535);
  for (let port = first; ; port++) {
    try {
      await new Promise<void>((ok, fail) => {
        const done = () => { server.off("error", failed); ok(); }, failed = (error: Error) => { server.off("listening", done); fail(error); };
        server.once("error", failed).once("listening", done).listen(port, at);
      });
      return;
    } catch (error) {
      if (port >= last || !TAKEN.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
    }
  }
}
const SWEEP_MS = 30_000;
/** A browser opens up to six connections; one address never holds more than this, so it cannot keep others out. */
export const CONNECTIONS_PER_ADDRESS = 16;
/** Far above what a household opens: it takes 32 devices at their own limit to use it up. */
const CONNECTIONS_IN_ALL = 512;
/** A phone on the home network sends its request at once; a socket that only waits or trickles is dropped. */
const HEADERS_MS = 5_000;

const REFUSED: Record<Exclude<ClaimResult, "ok">, { status: number; title: string; error: string }> = {
  wrong: { status: 403, title: "That code does not work", error: "Scan the code on your computer again." },
  expired: { status: 410, title: "This code has expired", error: "On your computer, make a new code and scan it." },
  used: { status: 410, title: "This code was already used", error: "On your computer, make a new code and scan it." },
  locked: { status: 429, title: "Pairing is paused", error: "Too many wrong codes. On your computer, make a new code." },
};
const DEVICES: Array<[RegExp, string]> = [[/iPad/, "iPad"], [/iPhone/, "iPhone"], [/Android.*Mobile/, "Android phone"], [/Android/, "Android tablet"], [/Windows|Macintosh|CrOS|Linux/, "Computer"]];
/* In this order: most browsers also call themselves Chrome and Safari. */
const BROWSERS: Array<[RegExp, string]> = [[/Edg(e|A|iOS)?\//, "Edge"], [/SamsungBrowser\//, "Samsung Internet"], [/OPR\/|OPiOS\//, "Opera"], [/Firefox\/|FxiOS\//, "Firefox"], [/Chrome\/|CriOS\//, "Chrome"], [/Safari\//, "Safari"]];
/** What the computer lists the phone as: words from these two lists only, chosen by the browser's own description.
 *  The phone never puts text of its own on the computer's screen. */
export function deviceName(agent: string | undefined): string {
  const word = (list: Array<[RegExp, string]>) => list.find(([mark]) => mark.test(agent ?? ""))?.[1];
  return [word(DEVICES) ?? "Phone", word(BROWSERS)].filter(Boolean).join(", ");
}
const cookie = (token: string) => `${PHONE_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${DEVICE_IDLE_DAYS * 86_400}`;

export type PhoneDoorOptions = { findNetwork?: () => Network | undefined | Promise<Network | undefined>; now?: () => number; /** How long a connection may take to say what it wants. */ headersMs?: number };
type Problem = "no-network" | "other-network" | "unknown-network" | "port" | "no-build";

export async function phoneDoorRoutes(app: FastifyInstance, pool: Pool, store: DiskStore, config: ServerConfig, options: PhoneDoorOptions = {}) {
  const findNetwork = options.findNetwork ?? lanNetwork, pairing = new PairingCode(options.now);
  const offered = !!config.localSingleUser && !config.guestPerBrowser;
  let server: Server | undefined, door: FastifyInstance | undefined, address = "", port = 0, problem: Problem | undefined;
  let sweep: ReturnType<typeof setInterval> | undefined;
  /* Whose door the listener and its code are: another workspace or person starts both over. */
  let holder = "";
  const heldBy = (owner: DoorOwner | undefined) => owner ? `${owner.workspaceId}/${owner.userId}` : "";
  /* Removed phones and their downloads still under way: Remove ends both at once. */
  const removed = new Set<string>(), sending = new Map<string, Set<ServerResponse>>();
  const devices = new WeakMap<IncomingMessage, Device>();
  /* A phone that no longer counts loses what is still being sent to it, except the answer being written now. */
  const end = (id: string, answering?: ServerResponse) => {
    removed.add(id);
    for (const response of sending.get(id) ?? []) if (response !== answering) response.destroy();
    sending.delete(id);
  };
  const deviceOf = (request: FastifyRequest) => {
    const device = devices.get(request.raw);
    if (!device) throw new HttpError(401, "Connect this phone first");
    return device;
  };

  async function buildDoor(uiRoot: string) {
    const inner = Fastify({ logger: false, bodyLimit: 512 });
    inner.setErrorHandler((error, _request, reply) => {
      if (error instanceof ZodError) return reply.code(400).send({ error: "Invalid request" });
      if (error instanceof HttpError) return reply.code(error.statusCode).send({ error: error.message });
      if ((error as { code?: string }).code?.startsWith("FST_")) return reply.code(400).send({ error: "Invalid request" });
      console.error(`[phone door] ${(error as Error).stack ?? String(error)}`);
      return reply.code(500).send({ error: "The computer could not complete this request" });
    });
    inner.get("/", async (request, reply) => {
      const token = phoneCookie(request.raw), device = devices.get(request.raw);
      reply.type("text/html; charset=utf-8");
      if (!device) return reply.header("Content-Security-Policy", CONNECT_POLICY).send(connectPage(!!token));
      return reply.header("Content-Security-Policy", APP_POLICY).header("Set-Cookie", cookie(token!)).send(await phoneAppPage(uiRoot));
    });
    inner.get("/connect.js", async (_request, reply) => reply.type("text/javascript; charset=utf-8").send(CONNECT_SCRIPT));
    /* The one write through the door. The page's own origin only, so another website cannot pair a phone. */
    inner.post("/pair", async (request, reply) => {
      if (request.headers.origin !== `http://${address}:${port}`) throw new HttpError(403, "Open the link from the code on your computer");
      if (!/^application\/json\s*(;|$)/i.test(request.headers["content-type"] ?? "")) throw new HttpError(415, "Invalid request");
      const { code } = z.object({ code: z.string().min(1).max(64) }).strict().parse(request.body);
      const result = pairing.claim(code, request.ip);
      if (result !== "ok") { const { status, ...words } = REFUSED[result]; return reply.code(status).send(words); }
      const claimedFor = holder, owner = await doorOwner(pool);
      if (!owner || heldBy(owner) !== claimedFor) throw new HttpError(410, "Use on my phone is turned off");
      /* A phone that pairs again is the same phone: its earlier row and cookie end. */
      const before = devices.get(request.raw);
      const { token } = await addDevice(pool, owner, deviceName(request.headers["user-agent"]), address);
      if (before) { await removeDevice(pool, before.workspaceId, before.id); end(before.id, reply.raw); }
      return reply.header("Set-Cookie", cookie(token)).send({ paired: true });
    });
    for (const folder of ["assets", "icons"]) {
      const root = path.join(uiRoot, folder);
      if (existsSync(root)) await inner.register(fastifyStatic, { root, prefix: `/${folder}/`, decorateReply: false, redirect: false, index: false, cacheControl: false, dotfiles: "deny" });
    }
    phoneReadRoutes(inner, pool, store, deviceOf);
    await inner.ready();
    return inner;
  }

  /* The gate, before anything is routed. */
  async function pass(request: IncomingMessage, response: ServerResponse) {
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    const refuse = (status: number, error: string) => { response.writeHead(status, { "content-type": "application/json; charset=utf-8" }); response.end(JSON.stringify({ error })); };
    /* Only a paired phone keeps its connection: a stranger's ends with the answer. */
    response.setHeader("Connection", "close");
    if (!hostAllowed(request, `${address}:${port}`)) return refuse(421, "Wrong address");
    const route = doorRoute(request.method, request.url);
    if (!route) return refuse(403, "Not available from a phone");
    const token = phoneCookie(request), found = token ? await deviceFor(pool, token) : undefined;
    const device = found && !removed.has(found.id) ? found : undefined;
    if (!device && !route.open) return refuse(401, "Connect this phone first");
    if (device) {
      devices.set(request, device);
      response.removeHeader("Connection");
      const open = sending.get(device.id) ?? new Set<ServerResponse>();
      sending.set(device.id, open.add(response));
      response.once("close", () => open.delete(response));
    }
    door!.routing(request, response);
  }

  async function close() {
    const listening = server, inner = door;
    server = undefined; door = undefined; address = ""; port = 0; sending.clear();
    pairing.clear();
    if (listening) { listening.closeAllConnections(); await new Promise<void>(done => listening.close(() => done())); }
    await inner?.close();
  }
  async function open(at: string) {
    const uiRoot = config.uiRoot;
    if (!uiRoot || !existsSync(path.join(uiRoot, "index.html"))) { problem = "no-build"; return; }
    door = await buildDoor(uiRoot);
    const headersMs = options.headersMs ?? HEADERS_MS;
    /* Node looks for late headers only every 30 seconds unless told: an idle socket would stay that long. */
    const listening = createServer({ requestTimeout: headersMs + 5_000, connectionsCheckingInterval: Math.min(headersMs, 1_000) }, (request, response) => {
      void pass(request, response).catch(error => {
        console.error(`[phone door] ${(error as Error).message}`);
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    });
    listening.headersTimeout = headersMs;
    listening.maxConnections = CONNECTIONS_IN_ALL;
    const held = new Map<string, number>();
    listening.on("connection", socket => {
      const from = socket.remoteAddress ?? "", count = (held.get(from) ?? 0) + 1;
      if (count > CONNECTIONS_PER_ADDRESS) { socket.destroy(); return; }
      held.set(from, count);
      socket.once("close", () => { const left = held.get(from)! - 1; if (left) held.set(from, left); else held.delete(from); });
    });
    try {
      await listenOnFreePort(listening, config.phoneDoorPort ?? PHONE_DOOR_PORT, at);
    } catch { problem = "port"; await door.close(); door = undefined; return; }
    server = listening; address = at; port = (listening.address() as { port: number }).port; problem = undefined;
  }

  /* One change at a time: the listener follows the stored switch and the computer's current address. */
  let queue: Promise<unknown> = Promise.resolve();
  const sync = () => {
    const next = queue.then(async () => {
      const owner = offered ? await doorOwner(pool) : undefined, network = owner ? await findNetwork() : undefined;
      const at = network && owner?.network && sameNetwork(owner.network, network) ? network.address : undefined;
      if (holder !== heldBy(owner)) { await close(); holder = heldBy(owner); }
      if (!owner || !at) { await close(); problem = !owner ? undefined : !network ? "no-network" : recognised(network) ? "other-network" : "unknown-network"; }
      else if (at !== address) { await close(); await open(at); }
      /* A computer that changes its network, or had none, is picked up without anybody pressing anything. */
      if (owner && !sweep) { sweep = setInterval(() => void sync().catch(() => {}), SWEEP_MS); sweep.unref(); }
      if (!owner && sweep) { clearInterval(sweep); sweep = undefined; }
      return owner;
    });
    queue = next.catch(() => {});
    return next;
  };
  app.addHook("onReady", async () => { if (offered) await sync().catch(error => console.error(`[phone door] not opened: ${(error as Error).message}`)); });
  app.addHook("onClose", async () => { if (sweep) clearInterval(sweep); sweep = undefined; await queue; await close(); });

  /* The computer's side, on the studio's own server: an admin of this computer's studio, sitting at the computer. */
  const base = "/api/v1/workspaces/:workspaceId/phone-door";
  const atThisComputer = async (request: FastifyRequest): Promise<DoorOwner> => {
    if (!offered) throw new HttpError(404, "Use on my phone works in the app on your computer.");
    const { workspaceId } = z.object({ workspaceId: z.uuid() }).parse(request.params);
    const loopback = /^(::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/.test(request.ip) && /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(request.headers.host ?? "");
    if (!loopback) throw new HttpError(403, "Change this on the computer itself.");
    const user = await member(pool, request, workspaceId, "admin");
    return { workspaceId, userId: user.id };
  };
  const status = async ({ workspaceId }: DoorOwner) => {
    const owner = await sync(), on = owner?.workspaceId === workspaceId;
    return {
      on,
      problem: on ? problem ?? null : null,
      code: on ? pairing.state() : "none" as const,
      devices: on ? (await listDevices(pool, workspaceId)).map(({ address: paired, ...device }) => ({ ...device, addressChanged: !!address && paired !== address })) : [],
    };
  };
  const WHY: Record<Problem, string> = {
    "no-network": "This computer is not on a home network, so a phone cannot reach it.",
    "other-network": "This computer is on another network. Turn it on again to use your phone here.",
    "unknown-network": "CreativeField could not recognise this network. Check the Wi-Fi and try again.",
    port: "The phone connection could not start because other programs are in the way. Restart this computer and try again.",
    "no-build": "This copy of the app is missing its screens. Install it again.",
  };
  app.get(base, async request => status(await atThisComputer(request)));
  app.post(base, async request => {
    const owner = await atThisComputer(request), before = await doorOwner(pool);
    const network = await findNetwork();
    /* Refused before anything changes: a door that is already on keeps its home network and its phones. */
    if (network && !recognised(network)) throw new HttpError(409, WHY["unknown-network"]);
    if (before && before.workspaceId !== owner.workspaceId) await turnDoorOff(pool);
    removed.clear();
    await turnDoorOn(pool, owner, network);
    await sync();
    if (!server) { const why = WHY[problem ?? "no-network"]; await turnDoorOff(pool); await sync(); throw new HttpError(409, why); }
    return status(owner);
  });
  app.delete(base, async request => {
    const owner = await atThisComputer(request);
    await turnDoorOff(pool);
    await sync();
    return status(owner);
  });
  app.post(`${base}/code`, async request => {
    const { workspaceId } = await atThisComputer(request);
    const owner = await sync();
    if (owner?.workspaceId !== workspaceId) throw new HttpError(409, "Turn on Use on my phone first.");
    if (!server) throw new HttpError(409, WHY[problem ?? "no-network"]);
    const { code, expires } = pairing.make();
    return { url: `http://${address}:${port}/#${code}`, expiresAt: new Date(expires).toISOString() };
  });
  app.delete(`${base}/devices/:id`, async request => {
    const { workspaceId } = await atThisComputer(request), { id } = z.object({ id: z.uuid() }).parse(request.params);
    if (!await removeDevice(pool, workspaceId, id)) throw new HttpError(404, "That phone is already removed.");
    end(id);
    return { removed: id };
  });
}

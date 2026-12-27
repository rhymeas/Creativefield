/* One-click install of what a tool is missing on this computer's ComfyUI: model files and custom node packs.
   Sources come from native-workflows/model-sources.json (built by scripts/model-sources.mjs from the publishers'
   Hugging Face repositories). Files land in the folders ComfyUI itself reports (/internal/folder_paths).

   States (Pad, Current state: models-workers, "Install"):
     idle -> installing -> done | restart (new custom nodes need a ComfyUI restart) | failed | stopped
     restart -> restarting -> done (ComfyUI answers again) | failed
   Each file: queued -> working -> done | failed. Self-healing: a download resumes from its .part file, a busy server
   or a dropped connection gets three waits (2 s, 5 s, 15 s; server/download-retry.ts), every file is checked against
   its SHA-256 before it is used, and a file that already exists is never downloaded again
   (a stub or cut-off file under the model's name counts as missing: server/model-files.ts). Room for what is still
   to download, plus 5 GB, is checked before anything starts (server/download-room.ts).
   Only the local single-user app, from this computer, for a ComfyUI on this computer. */
import {createHash} from "node:crypto";
import {execFile} from "node:child_process";
import {createReadStream, createWriteStream, existsSync, readFileSync} from "node:fs";
import {chmod, mkdir, rename, rm, stat, truncate, writeFile} from "node:fs/promises";
import path from "node:path";
import {promisify} from "node:util";
import type {FastifyInstance, FastifyRequest} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError, member} from "./auth";
import type {ServerConfig} from "./config";
import {hubHeaders, hubPage, saveHubToken, useHubKey} from "./hf-access";
import {comingFiles} from "./install-coming";
import {folderFor, installPlace} from "./install-place";
import {clearBroken, fileState} from "./model-files";
import {capabilityReadiness} from "../src/capabilities/readiness";
import {termsOf} from "../src/capabilities/model-terms";
import {buildSlimCopies, slimFiles, slimFor, slimJobs, slimName, SOURCE_MARKER} from "./slim-build";
import {loadEngineManifest} from "./engine/manifest";
import {fetchRepoAt, runtimeOf, runtimePython} from "./engine/install";
import {engineRoot, modelRoot} from "./paths";
import {installRequirements, isLink, noteRequirementsInstalled, ownPackFolder, ownPackProviding, ownPacks, placeOwnPack, rememberPackFolder} from "./engine/own-packs";
import {ensureFilmStudio} from "./engine/film-studio-pack";
import {copyCandidates, hasLocalCopy, linkLocalCopy} from "./local-copy";
import {forgetPending, readPending, writePending} from "./pending-install";
import {relaunchWorker, workerProcess} from "./worker-restart";
import {addSample, bytesPerSecond, type RateSample} from "./download-rate";
import {answerError, giveUp, retryDelay, type DownloadError} from "./download-retry";
import {roomProblem} from "./download-room";
import {forgetRanges, RangesUnsupported, SEGMENT_MIN_BYTES, segmentedDownload} from "./segmented-download";
import type {CapabilityBundle, WorkerInventory} from "../src/capabilities/types";

const run = promisify(execFile);
/** A model file's source. `platform` ("win32-x64", "darwin-arm64") marks a program built for one system (the word
    search helper, .github/workflows/sam3serve.yml); `executable` files are made runnable after the download. */
type Source = {url: string; bytes: number; sha256?: string; platform?: string; executable?: boolean;
  /** Other public addresses of the very same file (same SHA-256), tried in order when `url` asks for a sign-in or is gone. */
  mirrors?: string[];
  /** The publisher asks for a free Hugging Face sign-in at `url`. */
  gated?: boolean;
  /** The model's terms, recorded where a mirror serves it: they were read, allow passing the file on, and travel with it. */
  license?: {name: string; url: string}};
type Sources = {models: Record<string, Source>; nodes: Record<string, {repo: string; with?: string[]}>};
/** Where downloads may come from: the publishers' Hugging Face repositories, and our own helper releases on GitHub. */
export function allowedSource(url: string) {
  try {
    const source = new URL(url);
    return source.protocol === "https:" && (source.hostname === "huggingface.co"
      || (source.hostname === "github.com" && source.pathname.startsWith("/rhymeas/Creativefield/releases/download/")));
  } catch { return false; }
}
const thisPlatform = `${process.platform}-${process.arch}`;
export const sources: Sources = (() => {
  try {
    const loaded = JSON.parse(readFileSync(path.resolve("native-workflows", "model-sources.json"), "utf8")) as Sources;
    /* Only HTTPS downloads from the allowed places; anything else in the file is ignored. */
    loaded.models = Object.fromEntries(Object.entries(loaded.models ?? {}).filter(([, source]) => allowedSource(source.url))
      .map(([name, source]) => [name, source.mirrors ? {...source, mirrors: source.sha256 ? source.mirrors.filter(allowedSource) : []} : source]));
    return loaded;
  }
  catch { return {models: {}, nodes: {}}; }
})();

/** Folders a node pack registers only once it is installed; until then the files go where that pack looks too. */
export const FOLDER_FALLBACK: Record<string, string> = {unet_gguf: "diffusion_models", unet: "diffusion_models", clip_gguf: "text_encoders", clip: "text_encoders"};

export type InstallItem = {kind: "model" | "node"; name: string; bytes: number; done: number; state: "queued" | "working" | "done" | "failed"; error?: string;
  url?: string; mirrors?: string[]; gated?: boolean; sha256?: string; repo?: string; commit?: string; location?: string;
  /** One of CreativeField's own packs (engine/own-packs.ts): copied from the app, not downloaded. */
  own?: boolean;
  /** The Film Studio: its editor and node packs (engine/film-studio-pack.ts). */
  film?: boolean;
  /** A program: made runnable once it is downloaded (Mac and Linux). */
  executable?: boolean;
  /** Needed only to make its smaller copy; deleted once that is made (slim-files.json dropOriginal). */
  temporary?: boolean;
  /** About what stays of a temporary file: the size of its smaller copy. */
  keeps?: number};
export type InstallJob = {capabilityId: string; workerId: string; title: string;
  state: "installing" | "restart" | "restarting" | "done" | "failed" | "stopped"; items: InstallItem[]; error?: string;
  /** The model's publisher asks for a free Hugging Face permission first: its page (hf-access.ts). */
  permission?: {page: string; model: string};
  /** How many more tools the setup downloads after this one (engine/first-setup.ts). */
  after?: number;
  /** Every file is there; smaller copies are being made for this computer (slim-build.ts). */
  preparing?: boolean;
  /** Bytes per second over the last 10 s while downloading; absent while unknown. */
  rate?: number};
export type InstallPlan = {items: InstallItem[]; bytes: number; manual: string[]};

export const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const LOOPBACK_IPS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/** A node pack installs at the commit the engine is pinned to: the code that was reviewed, not whatever is newest. */
let pins: Map<string, string> | undefined;
function pinned(repo: string): {commit?: string} {
  pins ??= new Map(loadEngineManifest().nodes.map(node => [node.repo.toLowerCase(), node.commit]));
  const commit = pins.get(repo.toLowerCase());
  return commit ? {commit} : {};
}

/** The node classes a tool names. */
export const toolNodes = (bundle: CapabilityBundle) => bundle.manifest.routes.flatMap(route => route.requirements ?? []).filter(need => need.kind === "node").map(need => need.name);

/** What the tool still needs on this worker, split into what can be installed and what stays manual. */
export function installPlan(bundle: CapabilityBundle, inventory: WorkerInventory, platform = thisPlatform): InstallPlan {
  const routeId = bundle.manifest.routes.find(route => route.execution === "local_comfy")?.id ?? "local";
  const missing = capabilityReadiness(bundle.manifest, routeId, inventory).missing ?? [];
  const route = bundle.manifest.routes.find(found => found.id === routeId);
  // Install optional bundled nodes alongside their weights, without blocking stock-only workers.
  for(const need of route?.requirements??[]){
    if(need.optional && need.kind==="node" && !inventory.nodes.includes(need.name) && ownPackProviding(need.name))missing.push(need);
  }
  /* Optional files (a speed-up such as the word search helper) come along when they have a source for this
     computer; without one they are left out quietly and the tool runs its slower way. When the optional files
     include programs built per system, they decide: no program for this computer, no data files for it either. */
  const optional = (route?.requirements ?? []).filter(need => need.optional && need.kind === "model" && sources.models[need.name]
    && (!sources.models[need.name].executable || /^[0-9a-f]{64}$/.test(sources.models[need.name].sha256 ?? "")));
  const programs = optional.filter(need => sources.models[need.name].platform);
  const usable = !programs.length || programs.some(need => sources.models[need.name].platform === platform);
  for (const need of usable ? optional : []) {
    const source = sources.models[need.name];
    if ((!source.platform || source.platform === platform) && !inventory.models.includes(`${need.location}/${need.name}`)) missing.push(need);
  }
  const items: InstallItem[] = [], manual: string[] = [], repos = new Set<string>(), own = new Set<string>(), packs = ownPacks(), nodes = toolNodes(bundle), slim = slimFiles();
  for (const need of missing) {
    if (need.kind === "model") {
      const small = slimFor(need.name, nodes, slim);
      if (small?.finished && allowedSource(small.finished.url)) {
        items.push({kind: "model", name: slimName(need.name, small), ...small.finished, done: 0, state: "queued", location: need.location});
        continue;
      }
      const source = sources.models[need.name];
      if (source) items.push({kind: "model", name: need.name, bytes: source.bytes, done: 0, state: "queued", url: source.url, sha256: source.sha256, location: need.location,
        ...(source.mirrors?.length ? {mirrors: source.mirrors} : {}), ...(source.gated ? {gated: true} : {}),
        ...(source.executable ? {executable: true} : {}), ...(small?.dropOriginal ? {temporary: true, ...(small.copyBytes ? {keeps: small.copyBytes} : {})} : {})});
      else manual.push(need.name);
    } else if (need.kind === "node") {
      const source = sources.nodes[need.name], pack = ownPackProviding(need.name, packs);
      if (pack) own.add(pack.name);
      else if (source) for (const repo of [...(source.with ?? []), source.repo]) repos.add(repo);
      else manual.push(need.name);
    }
  }
  /* A file that still needs the person's permission comes first, so the question is asked before gigabytes are fetched. */
  const asks = (item: InstallItem) => Number(!!item.gated && !item.mirrors?.length);
  items.sort((a, b) => asks(b) - asks(a));
  /* Node packs first, in the order their dependencies need (a pack's helpers before the pack), then the files. */
  const nodeItems: InstallItem[] = [...[...own].map(name => ({kind: "node" as const, name, bytes: 0, done: 0, state: "queued" as const, own: true})),
    ...[...repos].map(repo => ({kind: "node" as const, name: repo.split("/").pop() ?? repo, bytes: 0, done: 0, state: "queued" as const, repo, ...pinned(repo)}))];
  const all = [...nodeItems, ...items];
  return {items: all, bytes: all.reduce((sum, item) => sum + item.bytes, 0), manual};
}

/** What of a plan stays on the computer once its temporary files are gone. */
export const keptBytes = (items: Pick<InstallItem, "bytes" | "keeps">[]) => items.reduce((sum, item) => sum + (item.keeps ?? item.bytes), 0);

/** ComfyUI's own folder list, and the ComfyUI folder that holds custom_nodes. */
export async function comfyFolders(origin: string) {
  const response = await fetch(`${origin}/internal/folder_paths`, {signal: AbortSignal.timeout(5000)});
  if (!response.ok) throw new Error("ComfyUI did not list its folders. Update ComfyUI, then try again.");
  const folders = await response.json() as Record<string, string[] | [string[], unknown]>;
  const all = (key: string): string[] => { const value = folders[key]; const list = Array.isArray(value?.[0]) ? value[0] as string[] : value as string[] | undefined; return Array.isArray(list) ? list.filter(item => typeof item === "string") : []; };
  const first = (key: string) => all(key)[0];
  const customNodes = first("custom_nodes");
  return {first, all, customNodes, base: customNodes ? path.dirname(customNodes) : undefined};
}

/** The Python that runs this ComfyUI: portable (python_embeded beside it), Desktop or manual (.venv / venv). */
export function comfyPython(base: string) {
  return [path.join(base, "..", "python_embeded", "python.exe"), path.join(base, ".venv", "Scripts", "python.exe"), path.join(base, "venv", "Scripts", "python.exe"), path.join(base, ".venv", "bin", "python")]
    .find(candidate => existsSync(candidate));
}

/** The Python a running ComfyUI on this computer was started with, when none sits beside its folder (the HyperFlow
    worker runs ComfyUI-H3's venv from its own folder; Install found no Python there and skipped a pack's packages). */
export async function runningPython(origin: string) {
  if (process.platform !== "win32") return undefined;
  const found = await workerProcess(new URL(origin).port || "80").catch(() => undefined);
  return found && /python[^\\/]*\.exe$/i.test(found.exe) ? found.exe : undefined;
}

/** How to install a node pack's Python packages for the ComfyUI in `base`: CreativeField's engine with uv (its venv
    has no pip), any other ComfyUI with pip and its own Python. */
export function requirementsPython(base: string, python: string | undefined) {
  const root = engineRoot(), engine = runtimeOf(root, base);
  return engine ? runtimePython(root, engine) : python ? {python} : undefined;
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function sha256Of(file: string, signal: AbortSignal) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, {highWaterMark: 1 << 22})) { if (signal.aborted) throw new Error("stopped"); hash.update(chunk as Buffer); }
  return hash.digest("hex");
}

/** Stall rule: no byte for this long ends the connection and resumes on a new one (a download sat silent at 523 MB
    while the same file came at 90 MB/s on a fresh connection, 2026-12-10; the built-in timeout waited 5 minutes). */
export const DOWNLOAD_SILENT_MS = 30_000;
/** Resumes after a connection that brought bytes are free, but never more than this per file (a source that
    drips a few bytes and goes silent again must not hold the install forever). */
export const DOWNLOAD_MAX_RESUMES = 50;

/** Downloads one file into `dest` from its address, or from the next public copy of the same bytes when that address
    asks for a sign-in or is gone. Without any open copy the publisher's own refusal is the reason shown. */
export async function download(item: InstallItem, dest: string, signal: AbortSignal, silentMs = DOWNLOAD_SILENT_MS) {
  /* A program is run once it is here: without a checksum to prove it is the published build, it is never fetched. */
  if (item.executable && !/^[0-9a-f]{64}$/.test(item.sha256 ?? "")) throw Object.assign(new Error("This program has no checksum, so it was not downloaded."), {final: true});
  if (await alreadyHere(item, dest, signal)) { item.done = item.bytes; return; }
  let refused: DownloadError | undefined;
  for (const url of [item.url!, ...(item.sha256 ? item.mirrors ?? [] : [])]) {
    try { await downloadFrom({item, url, dest, signal, silentMs}); return; }
    catch (error) {
      const err = error as DownloadError;
      /* A refusal brought no bytes: no empty files stay behind. */
      if (err.final && !item.done) { await rm(`${dest}.part`, {force: true}); await forgetRanges(`${dest}.part`); }
      if (signal.aborted || !err.final || ![401, 403, 404, 410].includes(err.status ?? 0)) throw err;
      refused ??= err;
    }
  }
  throw refused;
}

/** The file is there and is the model. A stub or cut-off file is cleared away, and one of the right size but the wrong
    content too, so neither ever counts as installed. */
async function alreadyHere(item: InstallItem, dest: string, signal: AbortSignal) {
  const state = fileState(dest, item.bytes);
  if (state === "missing") return false;
  if (state === "usable" && (!item.sha256 || (await stat(dest)).size !== item.bytes || await sha256Of(dest, signal) === item.sha256)) return true;
  await clearBroken(dest);
  return false;
}

type Fetching = {item: InstallItem; url: string; dest: string; signal: AbortSignal; silentMs: number};
/** One address: resumes a .part file; size and SHA-256 are checked before it gets its final name. Large
    files come in several parts at once (server/segmented-download.ts); small ones, or a server that does not send
    parts, in one stream. */
async function downloadFrom({item, url, dest, signal, silentMs}: Fetching) {
  const part = `${dest}.part`;
  await mkdir(path.dirname(dest), {recursive: true});
  if (item.bytes >= SEGMENT_MIN_BYTES) {
    try { await downloadInParts({item, url, dest, signal, silentMs}, part); return; }
    catch (error) {
      if ((error as {code?: string}).code === "ENOSPC") throw new Error("The disk is full. Free some space, then try again; the download continues where it stopped.");
      if (!(error instanceof RangesUnsupported)) throw error;
    }
  }
  let resumes = 0;
  for (let attempt = 0; ; attempt++) {
    let have = existsSync(part) ? (await stat(part)).size : 0;
    if (have > item.bytes) { await truncate(part, 0); have = 0; }
    item.done = have;
    const started = have;
    /* Each connection has its own watchdog: a chunk resets it, silence aborts only this connection. */
    const stall = new AbortController();
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const quiet = () => { clearTimeout(watchdog); watchdog = setTimeout(() => stall.abort(), silentMs); };
    try {
      if (have < item.bytes) {
        const headers = hubHeaders(url);
        if (have) headers.range = `bytes=${have}-`;
        quiet();
        const response = await fetch(url, {headers, signal: AbortSignal.any([signal, stall.signal]), redirect: "follow"});
        if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw answerError(response); }
        if (!response.body) throw new Error("The download sent no data.");
        /* A sign-in or error page that answers 200 is not a model. */
        if (/^text\/html/i.test(response.headers.get("content-type") ?? "")) { await response.body.cancel().catch(() => undefined); throw Object.assign(new Error("The download address sent a web page instead of the model. Try again later."), {final: true}); }
        if (have && response.status !== 206) { have = 0; item.done = 0; }
        const out = createWriteStream(part, {flags: have ? "a" : "w"});
        try {
          for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
            quiet();
            if (!out.write(chunk)) await new Promise(resolve => out.once("drain", resolve));
            item.done += chunk.byteLength;
            /* Never more than the size the disk check was made for. */
            if (item.bytes > 0 && item.done > item.bytes) throw Object.assign(new Error("The download was larger than expected, so it was stopped."), {final: true});
          }
        } finally { clearTimeout(watchdog); await new Promise(resolve => out.end(resolve)); }
      }
      if (item.bytes > 0 && (await stat(part)).size !== item.bytes) throw new Error("The download ended before the file was complete.");
      if (item.sha256 && await sha256Of(part, signal) !== item.sha256) {
        await truncate(part, 0);
        /* The bytes are gone, so this was no progress: it counts as a failed attempt, not a free resume. */
        item.done = 0;
        throw new Error("The downloaded file did not match its checksum, so it was discarded.");
      }
      await rename(part, dest);
      if (item.executable && process.platform !== "win32") await chmod(dest, 0o755);
      item.done = item.bytes;
      return;
    } catch (error) {
      clearTimeout(watchdog);
      const err = error as DownloadError;
      if (signal.aborted) throw new Error("stopped");
      if (err.code === "ENOSPC") throw new Error("The disk is full. Free some space, then try again; the download continues where it stopped.");
      /* A connection that brought bytes before it broke or went silent is not a failed attempt: resume at once. */
      if (item.done > started && !err.final && ++resumes <= DOWNLOAD_MAX_RESUMES) { attempt = -1; continue; }
      const wait = err.final ? undefined : retryDelay(attempt, err);
      if (wait === undefined) throw err.final ? err : giveUp(err, stall.signal.aborted);
      await pause(wait);
    }
  }
}

/** The parallel path: up to three full downloads when the checksum keeps failing, as the single stream allows. */
async function downloadInParts({item, url, dest, signal, silentMs}: Fetching, part: string) {
  for (let round = 0; ; round++) {
    await segmentedDownload({url, bytes: item.bytes, part, headers: hubHeaders(url), signal, silentMs, onProgress: done => { item.done = done; }});
    if (!item.sha256 || await sha256Of(part, signal) === item.sha256) {
      await rename(part, dest);
      if (item.executable && process.platform !== "win32") await chmod(dest, 0o755);
      await forgetRanges(part);
      item.done = item.bytes;
      return;
    }
    await truncate(part, 0); await forgetRanges(part); item.done = 0;
    if (round >= 2) throw new Error("The downloaded file did not match its checksum, so it was discarded.");
  }
}

/** Clones a node pack into custom_nodes and installs its Python requirements with ComfyUI's own Python. */
export async function installNodePack(item: InstallItem, customNodes: string, python: string | undefined, signal?: AbortSignal) {
  if (item.film) {
    const tool = requirementsPython(path.dirname(customNodes), python);
    if (!tool) throw new Error("Could not find ComfyUI's Python to install what the Film Studio needs.");
    await ensureFilmStudio(customNodes, {python: tool, replaceUnstamped: true, signal});
    await rememberPackFolder(customNodes, tool.python);
    return;
  }
  const dir = path.join(customNodes, item.name);
  /* CreativeField's own pack: copied from the app (a broken or hand-made copy of the same name is replaced). */
  const pack = item.own ? ownPacks().find(entry => entry.name === item.name) : undefined;
  if (item.own) {
    if (!pack) throw new Error(`This app version does not ship ${item.name}.`);
    const {requirements} = await placeOwnPack(pack, customNodes, {replaceUnstamped: true});
    const tool = requirementsPython(path.dirname(customNodes), python);
    if (requirements) {
      if (!tool) throw new Error(`Could not find ComfyUI's Python to install what ${item.name} needs.`);
      await installRequirements([requirements], tool);
      await noteRequirementsInstalled(requirements);
    }
    /* App updates bring new pack files to this folder too (engine/routes.ts ownPackTargets). */
    await rememberPackFolder(customNodes, tool?.python);
    return;
  }
  /* A pinned commit (setup files) comes as GitHub's archive of that commit: no git needed, exactly that code. */
  if (!existsSync(dir) && item.commit) {
    const downloads = path.join(customNodes, ".creativefield-downloads");
    try { await fetchRepoAt(item.repo!, item.commit, dir, downloads, signal ?? new AbortController().signal); }
    catch (error) { await rm(dir, {recursive: true, force: true}).catch(() => undefined); throw new Error(`Could not download ${item.name}: ${(error as Error).message}`); }
    finally { await rm(downloads, {recursive: true, force: true}).catch(() => undefined); }
  }
  if (!existsSync(dir)) {
    try { await run("git", ["clone", "--depth", "1", item.repo!, dir], {timeout: 10 * 60_000}); }
    catch (error) { throw new Error((error as NodeJS.ErrnoException).code === "ENOENT" ? "Git is not installed. Install Git for Windows, then try again." : `Could not download ${item.name}.`); }
  }
  const requirements = path.join(dir, "requirements.txt");
  if (existsSync(requirements)) {
    const tool = requirementsPython(path.dirname(customNodes), python);
    if (!tool) throw new Error(`Could not find ComfyUI's Python to install what ${item.name} needs.`);
    await installRequirements([requirements], tool);
  }
}

/** Restarts ComfyUI with the command line it runs with now, so the person's own start options stay
    (worker-restart.ts: the venv's python.exe for a venv, the start script for the managed HyperFlow worker). */
export async function restartComfy(origin: string) {
  if (process.platform !== "win32") throw new Error("Restart ComfyUI yourself to load the new nodes.");
  const url = new URL(origin), found = await workerProcess(url.port || "80").catch(() => undefined);
  if (!found || !/main\.py/i.test(found.commandLine)) throw new Error("CreativeField could not restart ComfyUI. Close its window and start it again to load the new nodes.");
  await relaunchWorker(url.origin, found).catch(() => { throw new Error("CreativeField could not restart ComfyUI. Close its window and start it again to load the new nodes."); });
}

let job: InstallJob | undefined;
let abort: AbortController | undefined;
const installListeners = new Set<() => void>();

/** Notifies every open install SSE stream that the install job state or progress changed. */
export function emitInstallUpdate(): void {
  for (const listener of [...installListeners]) listener();
}

type InstallStreamClient = {
  workspaceId: string;
  authorize: () => Promise<unknown>;
  write: (data: string) => boolean;
  close: () => void;
  listener: () => void;
  heartbeat: ReturnType<typeof setInterval>;
  closed: boolean;
};

export async function installRoutes(app: FastifyInstance, pool: Pool, config: ServerConfig, catalogue: CapabilityBundle[]) {
  const base = "/api/v1/workspaces/:workspaceId";
  const params = z.object({workspaceId: z.uuid()});
  const target = z.object({capabilityId: z.string().min(1).max(200), workerId: z.uuid()}).strict();
  const streamClients = new Set<InstallStreamClient>();
  const workspaceStreamCount = (workspaceId: string) => {
    let count = 0;
    for (const client of streamClients) if (client.workspaceId === workspaceId) count++;
    return count;
  };
  const removeStreamClient = (client: InstallStreamClient) => {
    if (client.closed) return;
    client.closed = true;
    clearInterval(client.heartbeat);
    installListeners.delete(client.listener);
    streamClients.delete(client);
  };
  app.addHook("preClose", async () => {
    for (const client of [...streamClients]) { removeStreamClient(client); client.close(); }
  });

  useHubKey(config.masterKey);

  /** Only the one person on this computer, for a ComfyUI on this computer. */
  async function guard(request: FastifyRequest, admin = true) {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId, admin ? "admin" : "viewer");
    if (!config.localSingleUser || !LOOPBACK_IPS.has(request.ip)) throw new HttpError(403, "Installing runs only in the app on your own computer.");
    return workspaceId;
  }
  async function workerAndBundle(workspaceId: string, capabilityId: string, workerId: string) {
    const worker = (await pool.query("SELECT id,origin,kind,inventory FROM workers WHERE workspace_id=$1 AND id=$2", [workspaceId, workerId])).rows[0] as {id: string; origin: string; kind: string; inventory: WorkerInventory} | undefined;
    if (!worker || worker.kind === "cloud" || !LOOPBACK_HOSTS.has(new URL(worker.origin).hostname)) throw new HttpError(400, "Install works for ComfyUI on this computer.");
    const bundle = catalogue.find(item => item.manifest.id === capabilityId);
    if (!bundle) throw new HttpError(404, "Unknown tool.");
    return {worker, bundle};
  }

  app.get(`${base}/install/plan`, async request => {
    const workspaceId = await guard(request, false);
    const {capabilityId, workerId} = target.parse(request.query);
    const {worker, bundle} = await workerAndBundle(workspaceId, capabilityId, workerId);
    const plan = installPlan(bundle, worker.inventory ?? {online: false, nodes: [], models: [], credentials: []});
    const folders = await comfyFolders(worker.origin).catch(() => undefined);
    return {bytes: plan.bytes, stays: keptBytes(plan.items), terms: termsOf(plan.items.map(item => item.name)), files: plan.items.length, manual: plan.manual, coming: comingFiles(plan.items, job, worker.id), ...(folders ? await installPlace(folders, plan.items) : {drive: null, drives: []}), items: plan.items.map(({kind, name, bytes}) => ({kind, name, bytes}))};
  });

  app.get(`${base}/install`, async request => { await guard(request, false); return job ?? {state: "idle"}; });

  app.get(`${base}/install/stream`, async (request, reply) => {
    const workspaceId = await guard(request, false);
    if (streamClients.size >= 128 || workspaceStreamCount(workspaceId) >= 16) throw new HttpError(429, "Too many open install connections");
    let sending = false;
    let dirty = false;
    let lastAuthAt = Date.now();
    let lastSentState = job?.state;
    const push = async () => {
      if (client.closed) return;
      if (sending) { dirty = true; return; }
      sending = true;
      try {
        const now = Date.now();
        const stateChanged = job?.state !== lastSentState;
        if (stateChanged || now - lastAuthAt >= 10_000) {
          try { await client.authorize(); lastAuthAt = now; }
          catch {
            removeStreamClient(client);
            if (!reply.raw.destroyed && !reply.raw.writableEnded) reply.raw.write("event: access-denied\ndata: {}\n\n");
            client.close();
            return;
          }
        }
        if (client.closed) return;
        lastSentState = job?.state;
        const frame = `event: install\ndata: ${JSON.stringify(job ?? {state: "idle"})}\n\n`;
        if (!client.write(frame)) { removeStreamClient(client); client.close(); }
      } finally {
        sending = false;
        if (dirty && !client.closed) { dirty = false; void push(); }
      }
    };
    const client: InstallStreamClient = {
      workspaceId,
      authorize: () => guard(request, false),
      write: data => !reply.raw.destroyed && !reply.raw.writableEnded && reply.raw.write(data),
      close: () => { if (!reply.raw.destroyed && !reply.raw.writableEnded) reply.raw.end(); },
      listener: () => { void push(); },
      heartbeat: setInterval(() => {
        if (client.closed) return;
        if (!client.write(": keepalive\n\n")) { removeStreamClient(client); client.close(); }
      }, 15_000),
      closed: false,
    };
    client.heartbeat.unref?.();
    streamClients.add(client);
    installListeners.add(client.listener);
    reply.raw.once("close", () => removeStreamClient(client));
    reply.hijack();
    reply.raw.writeHead(200, {"Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no", "X-Content-Type-Options": "nosniff"});
    reply.raw.flushHeaders();
    if (!client.write(`event: install\ndata: ${JSON.stringify(job ?? {state: "idle"})}\n\n`)) {
      removeStreamClient(client);
      client.close();
    }
  });

  app.post(`${base}/install/stop`, async request => { await guard(request); abort?.abort(); emitInstallUpdate(); return job ?? {state: "idle"}; });

  /* The person's own Hugging Face access key, typed into the permission step; checked, saved, never sent back. */
  app.post(`${base}/install/permission`, async request => {
    await guard(request);
    const {token} = z.object({token: z.string().trim().min(8).max(300).regex(/^\S+$/)}).strict().parse(request.body ?? {});
    await saveHubToken(token).catch(error => { throw new HttpError(400, (error as Error).message); });
    return {saved: true};
  });

  app.post(`${base}/install`, async request => {
    const workspaceId = await guard(request);
    const {capabilityId, workerId, drive} = target.extend({drive: z.string().min(1).max(260).optional()}).parse(request.body ?? {});
    const {worker, bundle} = await workerAndBundle(workspaceId, capabilityId, workerId);
    const plan = installPlan(bundle, worker.inventory ?? {online: false, nodes: [], models: [], credentials: []});
    if (!plan.items.length) throw new HttpError(409, plan.manual.length ? "What this tool still needs cannot be installed automatically. Models shows the files." : "Nothing is missing.");
    /* Other ComfyUIs on this computer may already have a file: it is linked instead of downloaded (server/local-copy.ts). */
    const siblings = (await pool.query("SELECT origin FROM workers WHERE workspace_id=$1 AND id<>$2 AND kind<>'cloud'", [workspaceId, workerId])).rows
      .map(row => String(row.origin)).filter(origin => { try { return LOOPBACK_HOSTS.has(new URL(origin).hostname) && origin !== worker.origin; } catch { return false; } });
    return beginInstall({capabilityId, workerId, title: bundle.manifest.title, origin: worker.origin, items: plan.items, siblings, drive, nodes: toolNodes(bundle)});
  });
}

/** Starts the one install job: node packs, then files, into the folders ComfyUI reports; restarts ComfyUI when
    nodes were added. Used by a tool's Install and by a setup file (server/setup-file.ts). */
export async function beginInstall(input: {capabilityId: string; workerId: string; title: string; origin: string; items: InstallItem[];
  /** Other ComfyUIs on this computer: a file one of them already has is linked, not downloaded. */ siblings?: string[];
  /** The drive picked for the files, among those this ComfyUI reads (install-place.ts). */ drive?: string;
  /** Tools that follow in the same setup. */ after?: number;
  /** The node classes the tool uses: they say which smaller copies to make (slim-build.ts). */ nodes?: string[]}): Promise<InstallJob> {
  if (job?.state === "installing" || job?.state === "restarting") throw new HttpError(409, "An install is already running.");
  const folders = await comfyFolders(input.origin).catch(error => { throw new HttpError(409, (error as Error).message); });
  if (!folders.base || !folders.customNodes) throw new HttpError(409, "ComfyUI did not say where its folders are. Update ComfyUI, then try again.");
  const targets = new Map<InstallItem, string>();
  for (const item of input.items.filter(entry => entry.kind === "model")) {
    /* A folder one of our own packs registers (sams, inpaint) is not listed until that pack has loaded: it is
       <ComfyUI>/models/<folder>, where the pack looks. */
    const folder = folderFor(folders, item.location ?? "", input.drive)
      ?? (item.location && ownPackFolder(item.location) ? path.join(isLink(path.join(folders.base, "models")) || !runtimeOf(engineRoot(), folders.base) ? path.join(folders.base, "models") : modelRoot(), item.location) : undefined);
    if (!folder || item.name.split(/[\\/]/).includes("..")) throw new HttpError(409, `ComfyUI has no folder for ${item.name}.`);
    targets.set(item, path.join(folder, item.name));
  }
  const siblingFolders = (await Promise.all((input.siblings ?? []).map(origin => comfyFolders(origin).catch(() => undefined))))
    .filter((found): found is Awaited<ReturnType<typeof comfyFolders>> => Boolean(found));
  /* Room for what is still to download on each drive, plus 5 GB to spare; a file another ComfyUI here has on the same
     drive is linked and needs no download bytes, but a temporary original still needs room for its smaller copy. */
  const roomTargets = new Map<{bytes: number; temporary?: boolean; keeps?: number}, string>();
  for (const [item, dest] of targets) {
    if (!hasLocalCopy(item, dest, copyCandidates(siblingFolders, item.location, item.name))) roomTargets.set(item, dest);
    else if (item.temporary) roomTargets.set({bytes: 0, temporary: true, keeps: Math.max(item.keeps ?? 0, Math.ceil(item.bytes * 0.65))}, dest);
  }
  const room = await roomProblem(roomTargets);
  if (room) throw new HttpError(409, room);
  job = {capabilityId: input.capabilityId, workerId: input.workerId, title: input.title, state: "installing", items: input.items, ...(input.after ? {after: input.after} : {})};
  abort = new AbortController();
  const current = job, signal = abort.signal;
  emitInstallUpdate();
  /* A tool's download continues after the app is closed and opened again (server/install-resume.ts). A resumed
     install keeps its start count; a new one starts at zero. */
  const resumed = readPending();
  if (input.capabilityId !== "setup" && !input.items.some(item => item.film)) writePending({capabilityId: input.capabilityId, workerId: input.workerId,
    starts: resumed?.capabilityId === input.capabilityId && resumed.workerId === input.workerId ? resumed.starts : 0});
  /* Download speed for the time-left estimate (server/download-rate.ts). */
  const samples: RateSample[] = [];
  const meter = setInterval(() => {
    addSample(samples, {at: Date.now(), bytes: current.items.reduce((sum, item) => sum + Math.min(item.done, item.bytes), 0)});
    current.rate = bytesPerSecond(samples);
    emitInstallUpdate();
  }, 1000);
  meter.unref?.();
  void (async () => {
    await run().catch(error => { current.state = "failed"; current.error = (error as Error).message; });
    clearInterval(meter); current.rate = undefined;
    if (current.state !== "failed") forgetPending();
    emitInstallUpdate();
  })();
  return job;

  async function run() {
    const python = comfyPython(folders.base!) ?? await runningPython(input.origin);
    let nodesAdded = false;
    for (const item of current.items) {
      if (signal.aborted) break;
      item.state = "working";
      emitInstallUpdate();
      try {
        if (item.kind === "node") { await installNodePack(item, folders.customNodes!, python, signal); nodesAdded = true; }
        else if (await markTemporary(item, targets.get(item)!), await linkLocalCopy(item, targets.get(item)!, copyCandidates(siblingFolders, item.location, item.name), signal)) item.done = item.bytes;
        else await download(item, targets.get(item)!, signal);
        item.state = "done";
        emitInstallUpdate();
      } catch (error) {
        item.state = "failed"; item.error = (error as Error).message;
        if (signal.aborted) break;
        current.state = "failed"; current.error = item.error;
        const page = (error as DownloadError).status === 401 || (error as DownloadError).status === 403 ? hubPage(item.url ?? "") : undefined;
        if (page) current.permission = {page, model: current.title};
        emitInstallUpdate();
        return;
      }
    }
    const smaller = signal.aborted ? [] : slimJobs([...targets.values()], input.nodes ?? []);
    if (smaller.length) {
      current.preparing = true;
      emitInstallUpdate();
      try {
        await buildSlimCopies(smaller, {customNodes: folders.customNodes!, python, signal});
      } finally {
        current.preparing = undefined;
        emitInstallUpdate();
      }
    }
    if (signal.aborted) { current.state = "stopped"; emitInstallUpdate(); return; }
    if (nodesAdded) {
      current.state = "restarting";
      emitInstallUpdate();
      try {
        await restartComfy(input.origin);
        for (let tries = 0; tries < 60; tries++) {
          await pause(3000);
          if (await fetch(`${input.origin}/system_stats`, {signal: AbortSignal.timeout(2000)}).then(r => r.ok, () => false)) { current.state = "done"; emitInstallUpdate(); return; }
        }
        current.state = "restart"; current.error = "ComfyUI did not come back after the restart. Start it again yourself.";
        emitInstallUpdate();
      } catch (error) { current.state = "restart"; current.error = (error as Error).message; emitInstallUpdate(); }
      return;
    }
    current.state = "done";
    emitInstallUpdate();
  }
}

/** Marks a file that is fetched only for its smaller copy, before its first byte: slim_build.py may delete it afterwards.
    A file that is already here belongs to the person and gets no mark. */
export async function markTemporary(item: InstallItem, dest: string) {
  if (!item.temporary || fileState(dest, item.bytes) !== "missing") return;
  await mkdir(path.dirname(dest), {recursive: true});
  await writeFile(dest + SOURCE_MARKER, "CreativeField deletes this model file once its smaller copy is made.\n");
}

/** The running or last install job, if any. */
export const installJob = () => job;

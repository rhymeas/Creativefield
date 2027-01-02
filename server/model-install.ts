/* One-click install of what a tool is missing on this computer's ComfyUI: model files and custom node packs.
   Sources come from native-workflows/model-sources.json (built by scripts/model-sources.mjs from the publishers'
   Hugging Face repositories). Files land in the folders ComfyUI itself reports (/internal/folder_paths).

   States (Pad, Current state: models-workers, "Install"):
     idle -> installing -> done | restart (new custom nodes need a ComfyUI restart) | failed | stopped
     restart -> restarting -> done (ComfyUI answers again) | failed
   One job at a time. Another Install waits its turn and then starts by itself, with what is missing then
   (server/install-queue.ts); one that cannot start shows as failed.
   Each file: queued -> working -> done | failed. Self-healing: a download resumes from its .part file, a busy server
   or a dropped connection gets three waits (2 s, 5 s, 15 s; server/download-retry.ts), every file is checked against
   its SHA-256 before it is used, and a file that already exists is never downloaded again
   (a stub or cut-off file under the model's name counts as missing: server/model-files.ts). Room for what is still
   to download, plus 5 GB, is checked before anything starts (server/download-room.ts).
   Only the local single-user app, from this computer, for a ComfyUI on this computer. */
import {createHash} from "node:crypto";
import {execFile} from "node:child_process";
import {createReadStream, existsSync, readFileSync} from "node:fs";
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
import {alreadyAsked, carryOver, claimTurn, dropEntries, forgetRunning, holding, joinLine, leaveLine, OFFLINE, onQueueChange, openEntries, REMOVED_WORKER, sameInstall, waitingInstalls, type Asked, type Turn} from "./install-queue";
import {finishedEntries, type SettleRow} from "./install-settle";
import {probeWorker} from "./workers";
import {driveChoice, driveField, driveUsed, fileDrives, folderGone, folderGoneSentence, folderOfFile, installPlace, onPresentDrives, partWriter, ownFolders} from "./install-place";
import {clearBroken, fileState, refreshModelFolders} from "./model-files";
import {capabilityReadiness} from "../src/capabilities/readiness";
import {termsOf} from "../src/capabilities/model-terms";
import {buildSlimCopies, SLIM_GAVE_UP, slimFiles, slimFor, slimJobs, slimName, SOURCE_MARKER} from "./slim-build";
import {loadEngineManifest} from "./engine/manifest";
import {fetchRepoAt, runtimeOf, runtimePython} from "./engine/install";
import {engineRoot, modelRoot, localFolder} from "./paths";
import {NETWORK_COMFY, networkPath, noFolder} from "./network-folders";
import {installRequirements, inPackFolder, isLink, noteRequirementsInstalled, ownPackFolder, ownPackProviding, ownPacks, placeOwnPack, rememberPackFolder} from "./engine/own-packs";
import {installSidecarCuda} from "./engine/sidecar-cuda";
import {ensureFilmStudio, filmStudioFolder} from "./engine/film-studio-pack";
import {copyCandidates, hasLocalCopy, linkLocalCopy} from "./local-copy";
import {flushPending, forgetPending, keepDrives, pressedAgain, readDrives, readPending, writePending} from "./pending-install";
import {othersWork, relaunchWorker, waitForRelaunch, workerProcess} from "./worker-restart";
import {LaunchRefused} from "./engine/extra-models";
import {addSample, steadyRate, type RateSample} from "./download-rate";
import {answerError, giveUp, pauseUnlessStopped, retryDelay, type DownloadError} from "./download-retry";
import {roomProblem} from "./download-room";
import {forgetRanges, RangesUnsupported, SEGMENT_MIN_BYTES, segmentedDownload} from "./segmented-download";
import type {CapabilityBundle, WorkerInventory} from "../src/capabilities/types";
import {removeTree} from "../scripts/remove-folder.mjs";
import {systemStats} from "../scripts/comfy-system-stats.mjs";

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

export type InstallItem = {kind: "model" | "node" | "demo"; name: string; bytes: number; done: number; state: "queued" | "working" | "done" | "failed"; error?: string;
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
  /** How many more tools download after this one: the setup's (engine/first-setup.ts) and the waiting ones. */
  after?: number;
  /** Installs that wait for this job to end, then start by themselves (install-queue.ts). `title` for setup files. */
  waiting?: {capabilityId: string; workerId: string; title?: string}[];
  /** Earlier jobs that still need the person (failed, stopped, restart), kept while others download. */
  earlier?: InstallJob[];
  /** Failed without a press (a download that could not continue at app start): Jobs says it too. */
  unstarted?: boolean;
  /** The drive the files go to, kept for Continue and Try again (install-place.ts). */
  drive?: string;
  /** Failed because its ComfyUI was removed: said on any screen of the tool until the next press. */
  gone?: boolean;
  /** Every file is there; smaller copies are being made for this computer (slim-build.ts). */
  preparing?: boolean;
  /** "restarting" waits for the person's running picture or video to finish. */
  held?: boolean;
  /** The job goes on, but something to tell: a smaller copy could not be made (SLIM_GAVE_UP). */
  notice?: string;
  /** Bytes per second over the last 10 s while downloading; absent while unknown. */
  rate?: number};
export type InstallPlan = {items: InstallItem[]; bytes: number; manual: string[]};

export const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
/** Whether a ComfyUI at this address runs on this computer: only its folders mean anything here. */
export const onThisComputer = (origin: string) => { try { return LOOPBACK_HOSTS.has(new URL(origin).hostname); } catch { return false; } };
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

/** ComfyUI's own folder list, and the ComfyUI folder that holds custom_nodes. What it names goes to this computer's
    disk, so only a ComfyUI on this computer is asked and only a path on a drive counts (paths.ts localFolder): looking
    at \\host\share would make this computer contact that host and sign in to it. */
export async function comfyFolders(origin: string) {
  if (!onThisComputer(origin)) return {first: () => undefined, all: () => [] as string[], network: () => false, customNodes: undefined, base: undefined};
  /* No redirect: a ComfyUI on this computer must not be able to hand the question to another one. */
  const response = await fetch(`${origin}/internal/folder_paths`, {signal: AbortSignal.timeout(5000), redirect: "error"}).catch(() => { throw new Error(OFFLINE); });
  if (!response.ok) throw new Error("ComfyUI did not list its folders. Update ComfyUI, then try again.");
  const folders = await response.json() as Record<string, string[] | [string[], unknown]>;
  const named = (key: string): string[] => { const value = folders[key]; const list = Array.isArray(value?.[0]) ? value[0] as string[] : value as string[] | undefined; return Array.isArray(list) ? list : []; };
  const all = (key: string) => named(key).filter(localFolder);
  /** Every folder of this kind that counts is gone because they are on a network drive (network-folders.ts). */
  const network = (key: string) => [key, FOLDER_FALLBACK[key] ?? ""].some(kind => !all(kind).length && named(kind).some(networkPath));
  const first = (key: string) => all(key)[0];
  const customNodes = first("custom_nodes");
  return {first, all, network, customNodes, base: customNodes ? path.dirname(customNodes) : undefined};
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
  /* An example film is one exact published file: any other is fetched again. */
  if (item.kind === "demo") {
    if ((await stat(dest)).size === item.bytes && await sha256Of(dest, signal) === item.sha256) return true;
    await rm(dest, {force: true});
    return false;
  }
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
  await mkdir(path.dirname(dest), {recursive: true}).catch(error => { throw folderGone(error) ? new Error(folderGoneSentence(path.dirname(dest))) : error; });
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
        const out = partWriter(part, have > 0);
        try {
          for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
            quiet();
            await out.write(chunk);
            item.done += chunk.byteLength;
            /* Never more than the size the disk check was made for. */
            if (item.bytes > 0 && item.done > item.bytes) throw Object.assign(new Error("The download was larger than expected, so it was stopped."), {final: true});
          }
        } finally { clearTimeout(watchdog); await out.close(); }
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
      const lost = folderGone(err);
      if (item.done > started && !err.final && !lost && ++resumes <= DOWNLOAD_MAX_RESUMES) { attempt = -1; continue; }
      const wait = err.final ? undefined : retryDelay(attempt, err);
      if (wait === undefined) throw err.final ? err : lost ? new Error(folderGoneSentence(path.dirname(dest))) : giveUp(err, stall.signal.aborted);
      await pauseUnlessStopped(pause, wait, signal);
      if (signal.aborted) throw new Error("stopped");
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
    await ensureFilmStudio(customNodes, {python: tool, replaceUnstamped: true, signal, log: line => console.log(line)});
    await rememberPackFolder(customNodes, tool.python);
    return;
  }
  const dir = path.join(customNodes, item.name);
  /* CreativeField's own pack: copied from the app (a broken or hand-made copy of the same name is replaced). */
  const pack = item.own ? ownPacks().find(entry => entry.name === item.name) : undefined;
  if (item.own) {
    if (!pack) throw new Error(`This app version does not ship ${item.name}.`);
    const {requirements} = await inPackFolder(customNodes, () => placeOwnPack(pack, customNodes, {replaceUnstamped: true}));
    const tool = requirementsPython(path.dirname(customNodes), python);
    if (requirements) {
      if (!tool) throw new Error(`Could not find ComfyUI's Python to install what ${item.name} needs.`);
      await installRequirements([requirements], tool);
      await noteRequirementsInstalled(requirements);
    }
    if (tool && pack.cudaRuntime && !isLink(dir)) {
      await installSidecarCuda(dir, pack.cudaRuntime, tool).catch(() => {
        console.warn("The optional selector GPU runtime could not be installed. CPU selection remains available.");
      });
    }
    /* App updates bring new pack files to this folder too (engine/routes.ts ownPackTargets). */
    await rememberPackFolder(customNodes, tool?.python);
    return;
  }
  /* A pinned commit (setup files) comes as GitHub's archive of that commit: no git needed, exactly that code. */
  if (!existsSync(dir) && item.commit) {
    const downloads = path.join(customNodes, ".creativefield-downloads");
    try { await fetchRepoAt(item.repo!, item.commit, dir, downloads, signal ?? new AbortController().signal); }
    catch (error) { await removeTree(dir).catch(() => undefined); throw new Error(`Could not download ${item.name}: ${(error as Error).message}`); }
    finally { await removeTree(downloads).catch(() => undefined); }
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
export async function restartComfy(origin: string, deps: {find?: typeof workerProcess; request?: typeof fetch; relaunch?: typeof relaunchWorker} = {}) {
  if (process.platform !== "win32") throw new Error("Restart ComfyUI yourself to load the new nodes.");
  const url = new URL(origin), found = await (deps.find ?? workerProcess)(url.port || "80").catch(() => undefined);
  if (!found || !/main\.py/i.test(found.commandLine)) throw new Error("CreativeField could not restart ComfyUI. Close its window and start it again to load the new nodes.");
  if (await othersWork(url.origin, new Set(), deps.request ?? fetch)) throw new Error("A job of another program runs on ComfyUI. Restart ComfyUI when it is done to load the new nodes.");
  await (deps.relaunch ?? relaunchWorker)(url.origin, found).catch(error => { throw error instanceof LaunchRefused ? error : new Error("CreativeField could not restart ComfyUI. Close its window and start it again to load the new nodes."); });
}

/** Downloads that start their own way (server/film-demos.ts): Try again reaches them through POST /install. */
type OwnStart = (asked: {workspaceId: string; capabilityId: string; userId: string}) => Promise<void>;
const ownStarts = new Map<string, OwnStart>();
export const ownStart = (prefix: string, start: OwnStart) => { ownStarts.set(prefix, start); };

let job: InstallJob | undefined;
let abort: AbortController | undefined;
const installListeners = new Set<() => void>();
/** Tools the running job's own setup downloads after it. */
let follow = 0;

const line = () => waitingInstalls().map(({capabilityId, workerId, title}) => ({capabilityId, workerId, ...(capabilityId === "setup" ? {title} : {})}));

/** Writes the line onto the job, for every screen that follows it. */
function noteWaiting() {
  if (job) {
    const waiting = line();
    job.waiting = waiting.length ? waiting : undefined;
    job.after = follow + waiting.length || undefined;
    const queued = waitingInstalls();
    job.earlier = job.earlier?.filter(old => !queued.some(found => sameInstall(old, found)));
  }
  emitInstallUpdate();
}
onQueueChange(noteWaiting);

/** What the screens are told. While the very first job is still being prepared there is none yet: a second press is
    then answered with that one and the line behind it, so its button never looks dead. */
function installView(): InstallJob | {state: "idle"} {
  if (job) return job;
  /* The one being prepared was removed: the next in line stands for it. */
  const held = holding(), all = line(), first = held ?? all[0];
  const waiting = all.filter(found => !first || !sameInstall(found, first));
  return first && (waiting.length || !held) ? {capabilityId: first.capabilityId, workerId: first.workerId, title: first.title ?? "", state: "installing", items: [], ...(waiting.length ? {waiting} : {})} : {state: "idle"};
}

/** Takes out the failed, stopped and restart-waiting entries that have nothing left to do (server/install-settle.ts). */
export function settleInstalls(gone: (entry: InstallJob) => boolean) {
  const dropped = openEntries(job).filter(gone);
  if (!dropped.length) return;
  for (const entry of dropped) forgetPending(entry.capabilityId, entry.workerId);
  job = dropEntries(job, entry => dropped.includes(entry));
  noteWaiting();
}

/** An install that could not start: kept as a failed entry with its reason. A running job stays the one shown. */
export function noteFailedInstall(asked: Pick<Asked, "capabilityId" | "workerId" | "title" | "drive">, error: string, unstarted?: boolean) {
  const {capabilityId, workerId, title, drive} = asked;
  const failed: InstallJob = {capabilityId, workerId, title, state: "failed", items: [], error, ...(drive ? {drive} : {}), ...(unstarted ? {unstarted} : {}), ...(error === REMOVED_WORKER ? {gone: true} : {})};
  if (job?.state === "installing" || job?.state === "restarting") job.earlier = [failed, ...(job.earlier ?? []).filter(old => !sameInstall(old, failed))];
  else { follow = 0; job = carryOver(job, failed); }
  noteWaiting();
}

/** Set by installRoutes: after a job ended, its ComfyUI is read again for the entries that job may have settled. */
let afterJob: ((workerId: string) => Promise<void>) | undefined;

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
    flushPending();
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
  /** Takes out the open entries with nothing left to do, judged by every connected ComfyUI (install-settle.ts). */
  async function settle(live: boolean, probed?: {id: string; inventory: WorkerInventory}) {
    const open = openEntries(job);
    if (!open.length) return;
    const rows = (await pool.query("SELECT id,origin,inventory FROM workers")).rows as SettleRow[];
    const done = await finishedEntries(open, rows.map(row => row.id === probed?.id ? {...row, inventory: probed.inventory} : row), catalogue, live);
    settleInstalls(entry => done.has(entry));
  }
  afterJob = async workerId => {
    const row = (await pool.query("SELECT id,workspace_id,origin,api_prefix,kind,inventory FROM workers WHERE id=$1", [workerId])).rows[0];
    await settle(true, row && {id: workerId, inventory: await probeWorker(pool, catalogue, row)});
  };
  async function workerAndBundle(workspaceId: string, capabilityId: string, workerId: string) {
    const worker = (await pool.query("SELECT id,workspace_id,origin,api_prefix,kind,inventory FROM workers WHERE workspace_id=$1 AND id=$2", [workspaceId, workerId])).rows[0] as {id: string; workspace_id: string; origin: string; api_prefix: string; kind: string; inventory: WorkerInventory} | undefined;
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
    return {bytes: plan.bytes, stays: keptBytes(plan.items), terms: termsOf(plan.items.map(item => item.name)), files: plan.items.length, manual: plan.manual, coming: comingFiles(plan.items, job, worker.id), ...(folders ? await installPlace(ownFolders(folders), plan.items) : {drive: null, drives: []}), items: plan.items.map(({kind, name, bytes}) => ({kind, name, bytes}))};
  });

  app.get(`${base}/install`, async request => {
    await guard(request, false);
    /* `check`: the person pressed Check again, so a running ComfyUI may be asked. */
    await settle((request.query as {check?: string}).check !== undefined);
    return installView();
  });

  app.get(`${base}/install/stream`, async (request, reply) => {
    const workspaceId = await guard(request, false);
    await settle(false);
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
        const frame = `event: install\ndata: ${JSON.stringify(installView())}\n\n`;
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
    if (!client.write(`event: install\ndata: ${JSON.stringify(installView())}\n\n`)) {
      removeStreamClient(client);
      client.close();
    }
  });

  app.post(`${base}/install/stop`, async request => {
    await guard(request);
    /* The press names its install, so a late Stop never stops the one that started after it. */
    const which = target.extend({title: z.string().max(200).optional()}).nullish().parse(request.body);
    const running = holding() ?? (job?.state === "installing" || job?.state === "restarting" ? job : undefined);
    if (which && !(running && sameInstall(running, which))) return installView();
    abort?.abort(); forgetRunning(); emitInstallUpdate();
    /* Forgotten now, not when the job ends: an add-on's Python packages go on after Stop, and the app may close first. */
    if (running && !waitingInstalls().some(found => sameInstall(found, running))) forgetPending(running.capabilityId, running.workerId);
    return installView();
  });

  app.post(`${base}/install/remove`, async request => {
    await guard(request);
    const which = target.extend({title: z.string().max(200).optional()}).parse(request.body ?? {});
    if (leaveLine(which)) forgetPending(which.capabilityId, which.workerId);
    else {
      const running = holding();
      /* Too late to remove: what it downloads stays kept, so closing the app does not lose it. */
      if (running && sameInstall(running, which)) throw new HttpError(409, "It has already started, so it is no longer in the line.");
    }
    return installView();
  });

  /* The person's own Hugging Face access key, typed into the permission step; checked, saved, never sent back. */
  app.post(`${base}/install/permission`, async request => {
    await guard(request);
    const {token} = z.object({token: z.string().trim().min(8).max(300).regex(/^\S+$/)}).strict().parse(request.body ?? {});
    await saveHubToken(token).catch(error => { throw new HttpError(400, (error as Error).message); });
    return {saved: true};
  });

  app.post(`${base}/install`, async request => {
    const workspaceId = await guard(request);
    const {capabilityId, workerId, drive} = target.extend({drive: driveField}).parse(request.body ?? {});
    const own = [...ownStarts].find(([prefix]) => capabilityId.startsWith(prefix))?.[1];
    if (own) { await own({workspaceId, capabilityId, userId: (await member(pool, request, workspaceId, "admin")).id}); return installView(); }
    const {worker, bundle} = await workerAndBundle(workspaceId, capabilityId, workerId);
    pressedAgain(capabilityId, workerId);
    /* Continue and Try again name no drive: the one chosen before stays. */
    const last = [job, ...(job?.earlier ?? [])].find(old => old && sameInstall(old, {capabilityId, workerId}));
    const kept = drive ?? readPending(capabilityId, workerId)?.drive ?? last?.drive, told = drive ? undefined : last?.error;
    const plan = installPlan(bundle, worker.inventory ?? {online: false, nodes: [], models: [], credentials: []});
    if (!plan.items.length) {
      if (!plan.manual.length) settleInstalls(entry => entry.capabilityId === capabilityId && (entry.workerId === workerId || !!entry.gone));
      throw new HttpError(409, plan.manual.length ? "What this tool still needs cannot be installed automatically. Models shows the files." : "Nothing is missing.");
    }
    const begin = async (items: InstallItem[], turn: Turn, at = worker) => {
      /* Other ComfyUIs on this computer may already have a file: it is linked instead of downloaded (server/local-copy.ts). */
      const siblings = (await pool.query("SELECT origin FROM workers WHERE workspace_id=$1 AND id<>$2 AND kind<>'cloud'", [workspaceId, workerId])).rows
        .map(row => String(row.origin)).filter(origin => { try { return LOOPBACK_HOSTS.has(new URL(origin).hostname) && origin !== at.origin; } catch { return false; } });
      return beginInstall({capabilityId, workerId, title: bundle.manifest.title, origin: at.origin, items, siblings, drive: kept, told, nodes: toolNodes(bundle), turn});
    };
    return installOrWait({capabilityId, workerId, title: bundle.manifest.title, items: plan.items, drive: kept}, turn => begin(plan.items, turn), async turn => {
      /* At its turn: read the ComfyUI again, the job before may have brought files or add-ons this tool shares. */
      const now = await workerAndBundle(workspaceId, capabilityId, workerId).catch(() => { throw new Error(REMOVED_WORKER); });
      const inventory = await probeWorker(pool, catalogue, now.worker).catch(() => undefined);
      if (!inventory?.online) throw new Error(OFFLINE);
      const fresh = installPlan(bundle, inventory);
      return fresh.items.length ? begin(fresh.items, turn, now.worker) : undefined;
    });
  });
}

/** A person's Install: starts at once, or waits its turn and then starts by itself. `later` is the start at its turn,
    with what is missing by then. Never refused because another install runs. */
export async function installOrWait(asked: Asked, now: (turn: Turn) => Promise<InstallJob | undefined>, later = now): Promise<InstallJob | {state: "idle"}> {
  /* Pressed again: "that ComfyUI was removed" has had its say. */
  settleInstalls(entry => !!entry.gone && entry.capabilityId === asked.capabilityId && (asked.capabilityId !== "setup" || entry.title === asked.title));
  const turn = claimTurn(asked);
  if (turn) {
    try { return await now(turn) ?? installView(); }
    finally { if (!turn.adopted) { turn.release(); noteWaiting(); } }
  }
  if (!alreadyAsked(asked)) {
    const {capabilityId, workerId, drive} = asked;
    /* Kept while it waits, so closing the app does not lose it (a setup file is not kept, pending-install.ts). */
    if (capabilityId !== "setup") writePending({capabilityId, workerId, starts: readPending(capabilityId, workerId)?.starts ?? 0, ...(drive ? {drive} : {})});
    let own: Turn | undefined;
    joinLine({...asked, start: async waited => { own = waited; if (!await later(waited) && !waited.removed) forgetPending(capabilityId, workerId); }, failed: error => {
      /* Removed while it was being prepared: it ends quietly. */
      if (!own?.removed) noteFailedInstall(asked, error.message);
    }});
  }
  return installView();
}

/** Starts the one install job: node packs, then files, into the folders ComfyUI reports; restarts ComfyUI when
    nodes were added. Used by a tool's Install and by a setup file (server/setup-file.ts). */
export async function beginInstall(input: {capabilityId: string; workerId: string; title: string; origin: string; items: InstallItem[];
  /** Other ComfyUIs on this computer: a file one of them already has is linked, not downloaded. */ siblings?: string[];
  /** The drive picked for the files, among those this ComfyUI reads (install-place.ts). */ drive?: string;
  /** The reason the person last read for this install: only after "drive is gone" do files go to another one. */ told?: string;
  /** Tools that follow in the same setup. */ after?: number;
  /** The node classes the tool uses: they say which smaller copies to make (slim-build.ts). */ nodes?: string[];
  /** The turn a waiting install was given (install-queue.ts); without one it is taken here, if free. */ turn?: Turn;
  /** Where a `demo` item is saved, by its name. */ targets?: Record<string, string>;
  /** Waits until ComfyUI may be restarted; its error leaves the job at "restart ComfyUI" with that reason. */
  beforeRestart?: (signal: AbortSignal, held?: (held: boolean) => void) => Promise<void>;
  /** Room needed beyond the downloads. */ room?: {bytes: number; dest: string}[];
  /** Runs after the downloads, while `preparing`; its error fails the job (one with `noResume` is not continued at
      the next app start). True: done for good, a late Stop changes nothing. */ finish?: (signal: AbortSignal) => Promise<void | boolean>}): Promise<InstallJob> {
  const turn = input.turn ?? claimTurn(input);
  if (!turn) throw new HttpError(409, "An install is already running.");
  try { return await startInstall(input, turn); }
  finally { if (!turn.adopted && !input.turn) { turn.release(); noteWaiting(); } }
}

async function startInstall(input: Parameters<typeof beginInstall>[0], turn: Turn): Promise<InstallJob> {
  const folders = ownFolders(await comfyFolders(input.origin).catch(error => { throw new HttpError(409, (error as Error).message); }));
  if (!folders.base || !folders.customNodes) throw new HttpError(409, folders.network?.("custom_nodes") ? NETWORK_COMFY : "ComfyUI did not say where its folders are. Update ComfyUI, then try again.");
  const own = {capabilityId: input.capabilityId, workerId: input.workerId};
  const before = input.drive ? {} : readDrives(own.capabilityId, own.workerId);
  const place = driveChoice(folders, input.items, input.drive, input.told, before), present = onPresentDrives(folders);
  if (place.refused) { noteFailedInstall(input, place.refused); throw new HttpError(409, place.refused); }
  const targets = new Map<InstallItem, string>();
  for (const item of input.items.filter(entry => entry.kind === "model")) {
    /* A folder one of our own packs registers (sams, inpaint) is not listed until that pack has loaded: it is
       <ComfyUI>/models/<folder>, where the pack looks. */
    const folder = folderOfFile(present, item.location ?? "", item.name, place.drive, before[item.name])
      ?? (item.location && ownPackFolder(item.location) ? path.join(isLink(path.join(folders.base, "models")) || !runtimeOf(engineRoot(), folders.base) ? path.join(folders.base, "models") : modelRoot(), item.location) : undefined);
    if (!folder || item.name.split(/[\\/]/).includes("..")) throw new HttpError(409, noFolder(folders, item.location ?? "", item.name));
    targets.set(item, path.join(folder, item.name));
  }
  for (const item of input.items.filter(entry => entry.kind === "demo")) targets.set(item, input.targets![item.name]);
  const siblingFolders = (await Promise.all((input.siblings ?? []).map(origin => comfyFolders(origin).catch(() => undefined))))
    .filter((found): found is Awaited<ReturnType<typeof comfyFolders>> => Boolean(found));
  /* Room for what is still to download on each drive, plus 5 GB to spare; a file another ComfyUI here has on the same
     drive is linked and needs no download bytes, but a temporary original still needs room for its smaller copy. */
  const roomTargets = new Map<{bytes: number; temporary?: boolean; keeps?: number}, string>();
  for (const [item, dest] of targets) {
    if (!hasLocalCopy(item, dest, copyCandidates(siblingFolders, item.location, item.name))) roomTargets.set(item, dest);
    else if (item.temporary) roomTargets.set({bytes: 0, temporary: true, keeps: Math.max(item.keeps ?? 0, Math.ceil(item.bytes * 0.65))}, dest);
  }
  for (const extra of input.room ?? []) roomTargets.set({bytes: extra.bytes}, extra.dest);
  const room = await roomProblem(roomTargets).catch(error => {
    if (!folderGone(error)) throw error;
    const refused = folderGoneSentence((error as NodeJS.ErrnoException).path ?? path.dirname([...roomTargets.values()][0]));
    noteFailedInstall(input, refused);
    throw new HttpError(409, refused);
  });
  if (room) throw new HttpError(409, room);
  if (turn.removed) throw new Error("Removed from the line.");
  const drive = place.drive ?? driveUsed(folders, input.items, [...targets.values()]);
  const current = job = carryOver(job, {capabilityId: input.capabilityId, workerId: input.workerId, title: input.title, state: "installing", items: input.items, ...(drive ? {drive} : {})});
  abort = new AbortController();
  const signal = abort.signal;
  if (turn.stopped) abort.abort();
  turn.adopted = true;
  follow = input.after ?? 0;
  noteWaiting();
  /* A tool's download continues after the app is closed and opened again (server/install-resume.ts). A resumed
     install keeps its start count; a new one starts at zero. */
  if (own.capabilityId !== "setup") keepDrives(own.capabilityId, own.workerId, fileDrives(folders, targets));
  if (own.capabilityId !== "setup" && !turn.stopped) writePending({...own, starts: readPending(own.capabilityId, own.workerId)?.starts ?? 0, ...(drive ? {drive} : {})});
  /* Download speed for the time-left estimate (server/download-rate.ts). */
  const samples: RateSample[] = [], steady = steadyRate();
  const meter = setInterval(() => {
    addSample(samples, {at: Date.now(), bytes: current.items.reduce((sum, item) => sum + Math.min(item.done, item.bytes), 0)});
    current.rate = steady(samples, Date.now());
    emitInstallUpdate();
  }, 1000);
  meter.unref?.();
  let noResume = false, finished = false;
  void (async () => {
    await run().catch(error => { current.state = "failed"; current.error = (error as Error).message; noResume = !!(error as {noResume?: boolean}).noResume; });
    clearInterval(meter); current.rate = undefined;
    /* Stop and Continue in quick succession: the new press is in the line already and keeps its entry. */
    if ((current.state !== "failed" || noResume) && !waitingInstalls().some(found => sameInstall(found, own))) forgetPending(own.capabilityId, own.workerId);
    if (current.state === "done" || current.state === "restart") keepDrives(own.capabilityId, own.workerId, null);
    emitInstallUpdate();
    turn.release();
    if (openEntries(job).some(entry => entry.workerId === own.workerId)) await afterJob?.(own.workerId).catch(() => undefined);
  })();
  return current;

  async function run() {
    const python = comfyPython(folders.base!) ?? await runningPython(input.origin);
    let nodesAdded = false;
    for (const item of current.items) {
      if (signal.aborted) break;
      item.state = "working";
      emitInstallUpdate();
      try {
        if (item.kind === "node") { await installNodePack(item, item.film ? filmStudioFolder(folders.all("custom_nodes"))! : folders.customNodes!, python, signal); nodesAdded = true; }
        else if (await markTemporary(item, targets.get(item)!), await linkLocalCopy(item, targets.get(item)!, copyCandidates(siblingFolders, item.location, item.name), signal)) item.done = item.bytes;
        else await download(item, targets.get(item)!, signal);
        if (item.kind === "model") await refreshModelFolders(targets.get(item)!, item.name);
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
        await buildSlimCopies(smaller, {customNodes: folders.customNodes!, python, signal, gaveUp: () => { current.notice = SLIM_GAVE_UP; }});
      } finally {
        current.preparing = undefined;
        emitInstallUpdate();
      }
    }
    if (input.finish && !signal.aborted) {
      current.preparing = true;
      emitInstallUpdate();
      try { finished = await input.finish(signal) === true; }
      catch (error) { if (!signal.aborted) throw error; }
      finally { current.preparing = undefined; }
    }
    if (signal.aborted && !finished) { current.state = "stopped"; emitInstallUpdate(); return; }
    if (nodesAdded) {
      current.state = "restarting";
      emitInstallUpdate();
      try {
        await input.beforeRestart?.(signal, held => { current.held = held; emitInstallUpdate(); });
        await restartComfy(input.origin);
        const answers = () => systemStats(input.origin, url => fetch(url, {signal: AbortSignal.timeout(2000)})).then(r => r.ok, () => false);
        if (await waitForRelaunch(input.origin, {answers, pause})) {
          /* This restart also finished what an earlier job was waiting a restart for. */
          current.earlier = current.earlier?.filter(old => old.state !== "restart");
          current.state = "done"; emitInstallUpdate(); return;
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

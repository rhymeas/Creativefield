/* Setup files: one file that says which models and add-ons a computer's ComfyUI has, so another
   CreativeField installs the same, and this computer has a backup of what it can do.

   A file is untrusted input when it comes from someone else. So:
   - it holds no paths, addresses, names of people or keys: folder + file name, size, download link, SHA-256,
     add-on repository and commit;
   - files download only from huggingface.co and only in formats that cannot run code (.safetensors, .gguf, .sft,
     .onnx), checked against their SHA-256;
   - add-ons (Python code that runs inside ComfyUI) install by themselves only from repositories CreativeField
     already knows (model-sources.json, the engine manifest), at the commit in the file. Others are listed.

   A model in a folder on a network drive is never looked at; ComfyUI's own list says it is there (listed-models.ts).
   Its size is then 0 in the file, which means unknown.

   Plan states (Current state: models-workers): present | download | add-on | yours (no public download) | refused
   (format or add-on source not allowed). Installing reuses the one install job (server/model-install.ts). */
import {existsSync, readdirSync, readFileSync, statSync} from "node:fs";
import path from "node:path";
import type {FastifyInstance, FastifyRequest} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError, member} from "./auth";
import type {ServerConfig} from "./config";
import {loadComfyLibrary} from "./comfy-library";
import {termsOf} from "../src/capabilities/model-terms";
import {GITHUB_REPO} from "./engine/install";
import {loadEngineManifest} from "./engine/manifest";
import {REMOVED_WORKER} from "./install-queue";
import {listedModels} from "./listed-models";
import {beginInstall, comfyFolders, FOLDER_FALLBACK, installOrWait, settleInstalls, sources, type InstallItem} from "./model-install";
import {templateModelLinks} from "./model-trial-sources";
import {isHuggingFaceUrl} from "./template-models";

export const SETUP_FORMAT = "creativefield-setup";
const SAFE_FORMAT = /\.(safetensors|gguf|sft|onnx)$/i;
const FILE = /^(?!.*\.\.)[\w .()+,@=-]+(\/[\w .()+,@=-]+){0,3}$/;
const FOLDER = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,79}$/;
/** Folders that hold no model files a setup can carry. */
const SKIP_FOLDERS = new Set(["custom_nodes", "configs"]);

const model = z.object({
  folder: z.string().regex(FOLDER), name: z.string().max(300).regex(FILE), bytes: z.number().int().nonnegative().max(1e12),
  url: z.string().max(1000).refine(isHuggingFaceUrl, "Only huggingface.co downloads").optional(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
}).strict();
const node = z.object({
  name: z.string().max(120).regex(/^[\w.-]+$/),
  repo: z.string().max(200).regex(GITHUB_REPO).optional(),
  commit: z.string().regex(/^[0-9a-f]{40}$/).optional(),
}).strict();
export const setupFileSchema = z.object({
  format: z.literal(SETUP_FORMAT), version: z.literal(1),
  name: z.string().trim().min(1).max(120), createdAt: z.string().max(40), app: z.string().max(40).optional(),
  nodes: z.array(node).max(1000), models: z.array(model).max(10000),
}).strict();
export type SetupFile = z.infer<typeof setupFileSchema>;

const normalRepo = (url: string) => url.trim().replace(/^git@github\.com:/, "https://github.com/").replace(/\.git$/, "").replace(/\/+$/, "");

/** The GitHub repository and commit of an add-on folder, read from its .git folder (no git needed). */
export function gitFacts(dir: string): {repo?: string; commit?: string} {
  const git = path.join(dir, ".git");
  try {
    const config = readFileSync(path.join(git, "config"), "utf8");
    const url = /\[remote "origin"\][^[]*?url\s*=\s*(\S+)/.exec(config)?.[1];
    const repo = url && GITHUB_REPO.test(normalRepo(url)) ? normalRepo(url) : undefined;
    const head = readFileSync(path.join(git, "HEAD"), "utf8").trim();
    let commit = /^[0-9a-f]{40}$/.test(head) ? head : undefined;
    const ref = /^ref:\s*(\S+)$/.exec(head)?.[1];
    if (ref) {
      const loose = path.join(git, ...ref.split("/"));
      commit = existsSync(loose) ? readFileSync(loose, "utf8").trim()
        : readFileSync(path.join(git, "packed-refs"), "utf8").split(/\r?\n/).find(line => line.endsWith(` ${ref}`))?.slice(0, 40);
    }
    return {repo, commit: commit && /^[0-9a-f]{40}$/.test(commit) ? commit : undefined};
  } catch { return {}; }
}

/** Add-on repositories CreativeField knows and installs by itself, with the commit CreativeField pins (engine manifest),
    or undefined for the pack's current version. A setup file's own commit is never used: GitHub serves a commit from
    any fork under the original repository's address, so a file could name a known pack and a stranger's code. */
export function knownRepos(): Map<string, string | undefined> {
  const repos = new Map<string, string | undefined>();
  for (const pack of Object.values(sources.nodes)) for (const repo of [pack.repo, ...(pack.with ?? [])]) repos.set(normalRepo(repo).toLowerCase(), undefined);
  try { for (const pack of loadEngineManifest().nodes) repos.set(normalRepo(pack.repo).toLowerCase(), pack.commit); } catch { /* no manifest: the model sources only */ }
  return repos;
}

/** Size and SHA-256 Hugging Face publishes for a file (X-Linked-Size / X-Linked-Etag), without downloading it. */
async function hubFacts(url: string): Promise<{bytes?: number; sha256?: string}> {
  try {
    const response = await fetch(url, {method: "HEAD", redirect: "manual", headers: {"user-agent": "CreativeField"}, signal: AbortSignal.timeout(10_000)});
    const etag = response.headers.get("x-linked-etag")?.replace(/"/g, "");
    return {bytes: Number(response.headers.get("x-linked-size")) || undefined, sha256: etag && /^[0-9a-f]{64}$/.test(etag) ? etag : undefined};
  } catch { return {}; }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({length: Math.min(limit, items.length)}, async () => { while (next < items.length) { const at = next++; out[at] = await fn(items[at]); } }));
  return out;
}

type LocalWorker = {id: string; name: string; origin: string; api_prefix: string};

/** This computer's setup: every model file ComfyUI lists and every add-on folder, with downloads where known. */
export async function exportSetup(worker: LocalWorker, name: string, appVersion?: string): Promise<SetupFile> {
  const library = await loadComfyLibrary(worker);
  if (!library.online) throw new HttpError(409, "ComfyUI is not answering, so its files cannot be listed. Start it, then try again.");
  const folders = await comfyFolders(worker.origin);
  const links = await templateModelLinks(worker.origin).catch(() => new Map<string, {url: string}>());
  const files = library.folders.filter(folder => !SKIP_FOLDERS.has(folder.name)).flatMap(folder => folder.files.map(file => ({folder: folder.name, name: file.replace(/\\/g, "/")})));
  const models = await mapLimit(files, 6, async file => {
    const onDisk = [...folders.all(file.folder), ...folders.all(FOLDER_FALLBACK[file.folder] ?? "")].map(dir => path.join(dir, file.name)).find(candidate => existsSync(candidate));
    /* 0: not readable from here (a network drive). An empty file that is read stays out, as before. */
    const bytes = onDisk ? statSync(onDisk).size : 0;
    const base = path.posix.basename(file.name);
    const known = sources.models[file.name] ?? sources.models[base];
    const url = known?.url ?? links.get(file.name)?.url ?? links.get(base)?.url;
    let sha256 = known?.sha256;
    if (url && !sha256 && isHuggingFaceUrl(url)) sha256 = (await hubFacts(url)).sha256;
    return {unread: !onDisk, model: {folder: file.folder, name: file.name, bytes, ...(url && isHuggingFaceUrl(url) ? {url} : {}), ...(sha256 ? {sha256} : {})}};
  });
  const nodes: SetupFile["nodes"] = [];
  if (folders.customNodes && existsSync(folders.customNodes)) {
    for (const entry of readdirSync(folders.customNodes, {withFileTypes: true})) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "__pycache__" || entry.name.endsWith(".disabled") || !/^[\w.-]+$/.test(entry.name)) continue;
      const facts = gitFacts(path.join(folders.customNodes, entry.name));
      nodes.push({name: entry.name, ...(facts.repo ? {repo: facts.repo} : {}), ...(facts.repo && facts.commit ? {commit: facts.commit} : {})});
    }
  }
  return setupFileSchema.parse({format: SETUP_FORMAT, version: 1, name, createdAt: new Date().toISOString(), ...(appVersion ? {app: appVersion} : {}),
    nodes: nodes.sort((a, b) => a.name.localeCompare(b.name)), models: models.filter(file => file.unread || file.model.bytes > 0 || file.model.url).map(file => file.model)});
}

export type SetupPlanLine = {kind: "model" | "node"; name: string; bytes: number; reason?: string};
export type SetupPlan = {name: string; present: number; install: SetupPlanLine[]; yours: SetupPlanLine[]; refused: SetupPlanLine[]; bytes: number; items: InstallItem[]};

/** What a setup file still needs on this ComfyUI, split into what installs by itself and what stays with the person. */
export async function planSetup(setup: SetupFile, origin: string, known = knownRepos()): Promise<SetupPlan> {
  const folders = await comfyFolders(origin), listed = listedModels(origin);
  const plan: SetupPlan = {name: setup.name, present: 0, install: [], yours: [], refused: [], bytes: 0, items: []};
  for (const pack of setup.nodes) {
    if (folders.customNodes && existsSync(path.join(folders.customNodes, pack.name))) { plan.present++; continue; }
    const line = {kind: "node" as const, name: pack.name, bytes: 0};
    if (!pack.repo) plan.yours.push({...line, reason: "Has no public source"});
    else if (!known.has(pack.repo.toLowerCase())) plan.refused.push({...line, reason: `Add-on from a source CreativeField does not know: ${pack.repo}`});
    else { plan.install.push(line); plan.items.push({kind: "node", name: pack.name, bytes: 0, done: 0, state: "queued", repo: pack.repo, commit: known.get(pack.repo.toLowerCase())}); }
  }
  for (const file of setup.models) {
    const where = [...folders.all(file.folder), ...folders.all(FOLDER_FALLBACK[file.folder] ?? "")];
    if (where.some(dir => existsSync(path.join(dir, file.name))) || await listed.has(file.folder, file.name)) { plan.present++; continue; }
    const line = {kind: "model" as const, name: file.name, bytes: file.bytes};
    if (!file.url) plan.yours.push({...line, reason: "Has no public download; copy it from the computer that made the setup"});
    else if (!SAFE_FORMAT.test(file.name)) plan.refused.push({...line, reason: "This file format can run code, so it is not downloaded by itself"});
    else { plan.install.push(line); plan.items.push({kind: "model", name: file.name, bytes: file.bytes, done: 0, state: "queued", url: file.url, sha256: file.sha256, location: file.folder}); }
  }
  /* Size and checksum come from Hugging Face itself where it says them, not from the file: a file that under-states a
     size must not get past the disk check (and download() stops at the size it was given). */
  /* A checksum in the file is what the setup means: when the hub now publishes another, the file there changed since
     the setup was made, and it is not swapped in silently. */
  const changed = new Set<InstallItem>(), unsized = new Set<InstallItem>();
  await mapLimit(plan.items.filter(item => item.kind === "model"), 6, async item => {
    const facts = await hubFacts(item.url!);
    if (facts.bytes) item.bytes = Math.max(item.bytes, facts.bytes);
    if (!item.bytes) unsized.add(item);
    if (facts.sha256 && item.sha256 && facts.sha256 !== item.sha256) changed.add(item);
    else if (facts.sha256) item.sha256 = facts.sha256;
    const line = plan.install.find(entry => entry.kind === "model" && entry.name === item.name);
    if (line) line.bytes = item.bytes;
  });
  const leave = (item: InstallItem, reason: string) => {
    plan.items.splice(plan.items.indexOf(item), 1);
    plan.install = plan.install.filter(line => !(line.kind === "model" && line.name === item.name));
    plan.refused.push({kind: "model", name: item.name, bytes: item.bytes, reason});
  };
  for (const item of changed) leave(item, "Changed on Hugging Face since this setup was made, so it is not downloaded by itself");
  /* Without a size there is no disk check and no way to tell a whole file: none is made up. */
  for (const item of unsized) if (!changed.has(item)) leave(item, "Its size could not be read, so it is not downloaded by itself. Try again later.");
  plan.bytes = plan.items.reduce((sum, item) => sum + item.bytes, 0);
  return plan;
}

const LOOPBACK_IPS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const params = z.object({workspaceId: z.uuid()});
const target = z.object({workerId: z.uuid()});
const withSetup = z.object({workerId: z.uuid(), setup: z.unknown()}).strict();

const readSetup = (value: unknown): SetupFile => {
  const parsed = setupFileSchema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, "This is not a CreativeField setup file, or it was changed by hand in a way it cannot use.");
  return parsed.data;
};
const appVersion = () => { try { return (JSON.parse(readFileSync(path.resolve("package.json"), "utf8")) as {version?: string}).version; } catch { return undefined; } };

/** Another download may have brought what this file's failed or stopped entry missed: with nothing left to fetch or
    to add by hand, the entry leaves. A restart still to do stays. */
function settleSetup(plan: SetupPlan, workerId: string) {
  if (plan.items.length || plan.yours.length || plan.refused.length) return;
  settleInstalls(entry => entry.capabilityId === "setup" && entry.workerId === workerId && entry.title === `setup “${plan.name}”` && entry.state !== "restart");
}

export async function setupFileRoutes(app: FastifyInstance, pool: Pool, config: ServerConfig) {
  const base = "/api/v1/workspaces/:workspaceId/setup";
  /** The app on this computer, for a ComfyUI on this computer: the files and add-on folders are read from disk. */
  async function localWorker(request: FastifyRequest, workerId: string, role: "viewer" | "admin") {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId, role);
    if (!config.localSingleUser || !LOOPBACK_IPS.has(request.ip)) throw new HttpError(403, "Setup files work in the app on your own computer.");
    const worker = await findWorker(workspaceId, workerId);
    if (!worker) throw new HttpError(400, "Setup files work with a ComfyUI on this computer.");
    return worker;
  }
  async function findWorker(workspaceId: string, workerId: string) {
    const worker = (await pool.query("SELECT id,name,origin,api_prefix,kind FROM workers WHERE workspace_id=$1 AND id=$2", [workspaceId, workerId])).rows[0] as LocalWorker & {kind: string} | undefined;
    return worker && worker.kind !== "cloud" && ["127.0.0.1", "localhost", "[::1]"].includes(new URL(worker.origin).hostname) ? worker : undefined;
  }

  app.get(`${base}/export`, async request => {
    const {workerId} = target.parse(request.query);
    const worker = await localWorker(request, workerId, "viewer");
    return exportSetup(worker, `${worker.name} setup`, appVersion());
  });

  app.post(`${base}/plan`, {bodyLimit: 8 << 20}, async request => {
    const input = withSetup.parse(request.body);
    const worker = await localWorker(request, input.workerId, "viewer");
    const {items, ...plan} = await planSetup(readSetup(input.setup), worker.origin);
    settleSetup({...plan, items}, worker.id);
    return {...plan, terms: termsOf(items.map(item => item.name))};
  });

  app.post(`${base}/install`, {bodyLimit: 8 << 20}, async request => {
    const input = withSetup.parse(request.body);
    const worker = await localWorker(request, input.workerId, "admin");
    const plan = await planSetup(readSetup(input.setup), worker.origin);
    if (!plan.items.length) {
      const left = plan.yours.length || plan.refused.length;
      settleSetup(plan, worker.id);
      throw new HttpError(409, left ? "Nothing in this setup can be installed by itself; the list says what is left." : "Everything in this setup is already here.");
    }
    const asked = {capabilityId: "setup", workerId: worker.id, title: `setup “${plan.name}”`};
    return installOrWait({...asked, items: plan.items}, turn => beginInstall({...asked, origin: worker.origin, items: plan.items, turn}), async turn => {
      const now = await findWorker(params.parse(request.params).workspaceId, worker.id);
      if (!now) throw new Error(REMOVED_WORKER);
      const fresh = await planSetup(readSetup(input.setup), now.origin);
      return fresh.items.length ? beginInstall({...asked, origin: now.origin, items: fresh.items, turn}) : undefined;
    });
  });
}

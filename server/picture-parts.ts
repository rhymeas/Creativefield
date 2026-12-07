/* Material drop on the canvas: names, only when a material is dropped. The local vision model (Qwen3-VL on
   a worker that has it, reference-describe.ts visionWorker) reads the picture at most 512 px with the chosen part tinted
   blue and names that part and the object, and names the dropped material in a few words, for the masked edit's
   instruction. The geometry (which part is under the pointer) never waits on this: it comes from the part grid.
   Each answer is read once per picture and cached. Nothing is generated here. */
import {mkdir, readFile, rename, unlink, writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import nodePath from "node:path";
import sharp from "sharp";
import {markUsed, noteWritten, thumbsRoot} from "./thumb-cache";
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError, member} from "./auth";
import type {DiskStore} from "./storage";
import {askPicture, visionWorker} from "./reference-describe";
import { projectOrLibraryAsset } from "./library-assets";

export const PART_INSTRUCTION = [
  "One part of the object in this picture is tinted blue.",
  "Name that part in one to three plain English words (for a chair: seat cushion, backrest, leg), and name the object.",
  "Then describe the light on that part in at most twelve words: where it comes from, how soft it is, the shadows it casts.",
  'Answer with JSON alone, like {"part":"seat cushion","object":"lounge chair","light":"soft window light from the left, contact shadow under the cushion"}.',
].join("\n");
/** The whole object was chosen (the Apply bar's Whole): naming one part of it sent "handle" and only the handle changed. */
export const WHOLE_INSTRUCTION = [
  "One whole object in this picture is tinted blue.",
  "Name that object in one to three plain English words (for example coffee mug, lounge chair, table lamp).",
  "Then describe the light on it in at most twelve words: where it comes from, how soft it is, the shadows it casts.",
  'Answer with JSON alone, like {"part":"coffee mug","light":"soft window light from the left, contact shadow under the base"}.',
].join("\n");
export const MATERIAL_INSTRUCTION = [
  "Name the material shown in this picture in at most eight words: its colour, the material and its finish or weave.",
  'For example "cognac brown full-grain leather" or "brushed brass with fine grain". Answer with the words alone.',
].join("\n");

const clean = (name: unknown) => typeof name === "string" ? name.toLowerCase().replace(/[^a-z0-9 \-]/g, " ").replace(/\s+/g, " ").trim() : "";
const short = (name: string) => name.length >= 2 && name.length <= 40 && name.split(" ").length <= 4;

/** The model's answer as `{part, object}`: JSON when it gave JSON, else the first short line as the part. Undefined
 *  when no usable part name came back. */
/** The light on the part, as the vision model saw it: a short plain phrase, or nothing. */
const lightOf = (value: unknown) => {
  const text = typeof value === "string" ? value.replace(/[^A-Za-z0-9 ,.\-]/g, " ").replace(/\s+/g, " ").trim().replace(/\.$/, "") : "";
  return text.length >= 6 && text.split(" ").length <= 16 ? text.charAt(0).toLowerCase() + text.slice(1) : undefined;
};
export function partFromAnswer(answer: string): {part: string; object?: string; light?: string} | undefined {
  let part = "", object = "", light: string | undefined;
  const json = answer.match(/\{[\s\S]*\}/)?.[0];
  try {
    const parsed = json ? JSON.parse(json) : undefined;
    if (parsed && typeof parsed === "object") { part = clean(parsed.part); object = clean(parsed.object); light = lightOf(parsed.light); }
  } catch { /* fall back to the first line */ }
  if (!part) part = clean(answer.split(/\r?\n/).map(line => line.trim()).find(Boolean)?.replace(/^.*?:\s*/, ""));
  if (!short(part)) return undefined;
  return {part, ...(short(object) && object !== part ? {object} : {}), ...(light ? {light} : {})};
}
/** A material's few words, or undefined when the answer is not a short phrase. */
export function materialFromAnswer(answer: string): string | undefined {
  const words = answer.split(/\r?\n/).map(line => line.trim()).filter(Boolean)[0]?.replace(/^["'“”\s]+|["'“”.\s]+$/g, "").replace(/\s+/g, " ") ?? "";
  return words && words.length <= 80 && words.split(" ").length <= 10 ? words.toLowerCase() : undefined;
}

const requestSchema = z.object({
  projectId: z.uuid(),
  /** The picture with the chosen part tinted. */ partAssetId: z.uuid().optional(),
  /** The material picture to name. */ materialAssetId: z.uuid().optional(),
  /** The tint covers the whole object: name the object, not one of its parts. */ whole: z.boolean().optional(),
}).strict().refine(body => body.partAssetId || body.materialAssetId, "Name a picture");

/* Part grids read straight from a worker (the CreativeField Part Grid node's direct route): bytes of the picture in, the
   packed parts PNG out, about twice as fast as a queued graph. Kept per worker and picture; a busy worker says 409 and the
   canvas falls back to the queued part grid workflow. */
const grids = new Map<string, Buffer>();
/* The fast path is the worker's part grid sidecar (scripts/part-grid/sidecar.py, its own process and SAM 3.1). The worker
   only says which port it listens on; the address is the stored worker's own host and that port, never a host, path or
   credentials the worker names (so a worker cannot point this server anywhere else). Kept for a minute. */
const sidecars = new Map<string, {url: string; at: number}>();
export function sidecarUrl(workerOrigin: string, answer: unknown): string | undefined {
  const reported = typeof answer === "object" && answer ? (answer as {port?: unknown; url?: unknown}) : {};
  let port = typeof reported.port === "number" ? reported.port : NaN;
  if (Number.isNaN(port) && typeof reported.url === "string") { try { port = Number(new URL(reported.url).port); } catch { /* not a URL */ } }
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return undefined;
  const origin = new URL(workerOrigin);
  if (origin.protocol !== "http:" && origin.protocol !== "https:") return undefined;
  return `${origin.protocol}//${origin.hostname.includes(":") ? `[${origin.hostname}]` : origin.hostname}:${port}`;
}
const discovering = new Map<string, Promise<string | undefined>>();
async function sidecarOf(worker: {origin: string; api_prefix: string}, fetcher: typeof fetch = fetch): Promise<string | undefined> {
  const known = sidecars.get(worker.origin);
  if (known && Date.now() - known.at < 60_000) return known.url;
  let pending = discovering.get(worker.origin);
  if (!pending) {
    pending = fetcher(`${worker.origin}${worker.api_prefix}/creativefield/part-grid/where`, {signal: AbortSignal.timeout(3_000), redirect: "error"})
      .then(response => response.ok ? response.json() : undefined)
      .catch(() => undefined)
      .then(answer => {
        const url = sidecarUrl(worker.origin, answer);
        if (url) sidecars.set(worker.origin, {url, at: Date.now()});
        return url;
      })
      .finally(() => { discovering.delete(worker.origin); });
    discovering.set(worker.origin, pending);
  }
  return pending;
}
const GRID_CACHE = 128;
const SHA1_CACHE = 256;
const assetSha1 = new Map<string, {sha1: string; storageKey: string}>();
function cacheAssetSha1(workspaceId: string, assetId: string, storageKey: string, sha1: string) {
  const cacheKey = `${workspaceId}|${assetId}`;
  assetSha1.delete(cacheKey);
  assetSha1.set(cacheKey, {sha1, storageKey});
  while (assetSha1.size > SHA1_CACHE) assetSha1.delete(assetSha1.keys().next().value!);
}
export function partGridDiskPath(sha256: string, root = thumbsRoot()): string | undefined {
  if (!/^[a-f0-9]{64}$/i.test(sha256)) return undefined;
  return nodePath.join(root, "part-grids", `v2-${sha256.toLowerCase()}.png`);
}
export async function readCachedPartGrid(sha256: string, root = thumbsRoot()): Promise<Buffer | undefined> {
  const filePath = partGridDiskPath(sha256, root);
  if (!filePath) return undefined;
  const png = await readFile(filePath).catch(() => undefined);
  if (png) markUsed(filePath);
  return png;
}
export async function writeCachedPartGrid(sha256: string, png: Buffer, root = thumbsRoot()): Promise<void> {
  const filePath = partGridDiskPath(sha256, root);
  if (!filePath) return;
  const part = `${filePath}.${process.pid}.${Date.now()}.part`;
  await mkdir(nodePath.dirname(filePath), {recursive: true});
  try {
    await writeFile(part, png);
    await rename(part, filePath);
    noteWritten(png.length);
  } catch (error) {
    await unlink(part).catch(() => {});
    throw error;
  }
}
type GridFetchResult = {ok: true; png: Buffer} | {ok: false; status: number; message: string};
const inFlightGrids = new Map<string, Promise<GridFetchResult>>();

/** Shared single-flight part-grid fetcher used by both `/part-grid` and `/part-grid/point` 404 recovery so concurrent
 *  requests for the same asset never trigger duplicate ONNX passes on the single-threaded sidecar. */
async function fetchPartGrid(
  worker: {origin: string; api_prefix: string},
  cacheKey: string,
  loadPicture: () => Promise<Buffer>,
  options: {forceRefresh?: boolean; sha256?: string; onLoaded?: (picture: Buffer) => void} = {},
): Promise<GridFetchResult> {
  if (!options.forceRefresh) {
    const cached = grids.get(cacheKey);
    if (cached) { grids.delete(cacheKey); grids.set(cacheKey, cached); return {ok: true, png: cached}; }
    if (options.sha256) {
      const disk = await readCachedPartGrid(options.sha256);
      if (disk) {
        grids.delete(cacheKey);
        grids.set(cacheKey, disk);
        while (grids.size > GRID_CACHE) grids.delete(grids.keys().next().value!);
        return {ok: true, png: disk};
      }
    }
  }
  const existing = inFlightGrids.get(cacheKey);
  if (existing) return existing;
  const work = (async (): Promise<GridFetchResult> => {
    const side = await sidecarOf(worker);
    if (!side) return {ok: false, status: 404, message: "This worker has no part grid sidecar"};
    const picture = await loadPicture();
    options.onLoaded?.(picture);
    const response = await askSidecar(worker, "/part-grid", () => ({
      method: "POST", body: picture,
      headers: {"Content-Type": "application/octet-stream"}, signal: AbortSignal.timeout(30_000), redirect: "error",
    }));
    if (response?.status === 409) return {ok: false, status: 409, message: "The worker is busy"};
    if (response?.status === 503) return {ok: false, status: 503, message: "The part finder is busy freeing memory"};
    if (!response?.ok || response.headers.get("content-type") !== "image/png") {
      return {ok: false, status: 502, message: "The worker could not find the parts"};
    }
    const png = Buffer.from(await response.arrayBuffer());
    if (png.length > 4 * 1024 * 1024) return {ok: false, status: 502, message: "The worker's answer was too large"};
    grids.delete(cacheKey);
    grids.set(cacheKey, png);
    while (grids.size > GRID_CACHE) grids.delete(grids.keys().next().value!);
    if (options.sha256) void writeCachedPartGrid(options.sha256, png).catch(() => {});
    return {ok: true, png};
  })().finally(() => {
    inFlightGrids.delete(cacheKey);
  });
  inFlightGrids.set(cacheKey, work);
  return work;
}
const recovering = new Map<string, Promise<string | undefined>>();

/** Stall rule (2026-12-04): a sidecar that does not answer (gone, not a busy 409) is forgotten, the worker's /where is
 *  asked again in a single-flight recovery per worker (it starts a dead sidecar), and concurrent callers wait together
 *  for its /health up to `timeoutMs` (40 s) before one retry. Sign of life: the sidecar's port; nothing else is freed. */
export async function askSidecar(
  worker: {origin: string; api_prefix: string},
  path: string,
  init: () => RequestInit,
  deps: {fetcher?: typeof fetch; wait?: (ms: number) => Promise<void>; timeoutMs?: number} = {},
): Promise<Response | undefined> {
  const fetcher = deps.fetcher ?? fetch;
  const wait = deps.wait ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const timeoutMs = deps.timeoutMs ?? 40_000;
  let side = await sidecarOf(worker, fetcher);
  if (!side) return undefined;
  const first = await fetcher(`${side}${path}`, init()).catch(() => undefined);
  if (first) return first;

  let recovery = recovering.get(worker.origin);
  if (!recovery) {
    recovery = (async () => {
      sidecars.delete(worker.origin);
      const next = await sidecarOf(worker, fetcher);
      if (!next) return undefined;
      for (const until = Date.now() + timeoutMs; Date.now() < until;) {
        const up = await fetcher(`${next}/health`, {signal: AbortSignal.timeout(2_000), redirect: "error"}).then(r => r.ok).catch(() => false);
        if (up) return next;
        await wait(1_000);
      }
      return undefined;
    })().finally(() => {
      recovering.delete(worker.origin);
    });
    recovering.set(worker.origin, recovery);
  }
  side = await recovery;
  if (!side) return undefined;
  return fetcher(`${side}${path}`, init()).catch(() => undefined);
}
const gridSchema = z.object({projectId: z.uuid(), assetId: z.uuid(), workerId: z.uuid()}).strict();

export async function picturePartsRoutes(app: FastifyInstance, pool: Pool, store: DiskStore) {
  /* Stage SAM 3.1 on a worker's GPU before a picture is read (a carry started, an edit just finished). The worker skips it
     while a render runs (202); nothing waits on the answer. */
  app.post("/api/v1/workspaces/:workspaceId/part-grid/warm", async (request) => {
    const {workspaceId} = z.object({workspaceId: z.uuid()}).parse(request.params);
    await member(pool, request, workspaceId, "creator");
    const {workerId} = z.object({workerId: z.uuid()}).strict().parse(request.body ?? {});
    const worker = (await pool.query("SELECT origin,api_prefix FROM workers WHERE workspace_id=$1 AND id=$2 AND enabled=true AND kind='local' AND inventory->'nodes' ? 'CreativeFieldPartGrid'", [workspaceId, workerId])).rows[0] as {origin: string; api_prefix: string} | undefined;
    if (!worker) return {warm: false};
    const side = await sidecarOf(worker);
    if (!side) return {warm: false};
    const response = await fetch(`${side}/warm`, {method: "POST", signal: AbortSignal.timeout(20_000), redirect: "error"}).catch(() => undefined);
    if (!response) {
      sidecars.delete(worker.origin);
      void sidecarOf(worker);
      return {warm: false};
    }
    return {warm: response.status === 200};
  });
  /* The parts at one point (the pointer rests on a picture): the worker decodes SAM's three levels there from the
     picture's kept encoding (~0.1 s). A worker that no longer keeps it reads the picture again first. */
  const pointSchema = z.object({projectId: z.uuid(), assetId: z.uuid(), workerId: z.uuid(), u: z.number().min(0).lt(1), v: z.number().min(0).lt(1), cacheOk: z.boolean().optional()}).strict();
  app.post("/api/v1/workspaces/:workspaceId/part-grid/point", async (request, reply) => {
    const {workspaceId} = z.object({workspaceId: z.uuid()}).parse(request.params);
    await member(pool, request, workspaceId, "creator");
    const body = pointSchema.parse(request.body ?? {});
    const worker = (await pool.query("SELECT origin,api_prefix FROM workers WHERE workspace_id=$1 AND id=$2 AND enabled=true AND kind='local' AND inventory->'nodes' ? 'CreativeFieldPartGrid'", [workspaceId, body.workerId])).rows[0] as {origin: string; api_prefix: string} | undefined;
    if (!worker) throw new HttpError(404, "No worker here can find a picture's parts");
    const asset = (await pool.query("SELECT storage_key,sha256,content_type FROM assets WHERE workspace_id=$1 AND project_id=$2 AND id=$3", [workspaceId, body.projectId, body.assetId])).rows[0];
    if (!asset || !["image/png", "image/jpeg", "image/webp"].includes(asset.content_type)) throw new HttpError(404, "Picture not found");
    const gridKey = `v2|${worker.origin}|${asset.sha256}`;
    if (body.cacheOk) {
      let cached = grids.get(gridKey);
      if (!cached && typeof asset.sha256 === "string") {
        cached = await readCachedPartGrid(asset.sha256);
        if (cached) {
          grids.delete(gridKey);
          grids.set(gridKey, cached);
          while (grids.size > GRID_CACHE) grids.delete(grids.keys().next().value!);
        }
      }
      if (cached) return reply.type("image/png").header("X-Part-Kind", "grid").send(cached);
    }
    const side = await sidecarOf(worker);
    if (!side) throw new HttpError(404, "This worker has no part grid sidecar");
    let bytes: Buffer | undefined;
    const loadBytes = async () => bytes ??= await readFile(await store.file(workspaceId, asset.storage_key));
    const cachedKey = assetSha1.get(`${workspaceId}|${body.assetId}`);
    let key = cachedKey && cachedKey.storageKey === asset.storage_key ? cachedKey.sha1 : undefined;
    if (!key) {
      key = createHash("sha1").update(await loadBytes()).digest("hex");
      cacheAssetSha1(workspaceId, body.assetId, asset.storage_key, key);
    }
    const ask = () => askSidecar(worker, "/point", () => ({method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({key, x: body.u, y: body.v}), signal: AbortSignal.timeout(10_000), redirect: "error"}));
    let response = await ask();
    if (response?.status === 404) {
      const picture = await loadBytes();
      response = await askSidecar(worker, `/point-image?x=${encodeURIComponent(String(body.u))}&y=${encodeURIComponent(String(body.v))}`, () => ({
        method: "POST", body: picture,
        headers: {"Content-Type": "application/octet-stream"}, signal: AbortSignal.timeout(30_000), redirect: "error",
      }));
      if (response?.status === 404) {
        const gridResult = await fetchPartGrid(worker, gridKey, loadBytes, {forceRefresh: true, sha256: asset.sha256});
        if (!gridResult.ok) throw new HttpError(gridResult.status, gridResult.message);
        response = await ask();
      }
    }
    if (response?.status === 409) throw new HttpError(409, "The worker is busy");
    if (response?.status === 503) throw new HttpError(503, "The part finder is busy freeing memory");
    if (!response?.ok || response.headers.get("content-type") !== "image/png") throw new HttpError(502, "The worker could not find the part");
    return reply.type("image/png").header("X-Part-Kind", "point").send(Buffer.from(await response.arrayBuffer()));
  });
  app.post("/api/v1/workspaces/:workspaceId/part-grid", async (request, reply) => {
    const {workspaceId} = z.object({workspaceId: z.uuid()}).parse(request.params);
    await member(pool, request, workspaceId, "creator");
    const body = gridSchema.parse(request.body ?? {});
    const worker = (await pool.query("SELECT origin,api_prefix FROM workers WHERE workspace_id=$1 AND id=$2 AND enabled=true AND kind='local' AND inventory->'nodes' ? 'CreativeFieldPartGrid'", [workspaceId, body.workerId])).rows[0] as {origin: string; api_prefix: string} | undefined;
    if (!worker) throw new HttpError(404, "No worker here can find a picture's parts");
    const asset = (await pool.query("SELECT storage_key,sha256,content_type FROM assets WHERE workspace_id=$1 AND project_id=$2 AND id=$3", [workspaceId, body.projectId, body.assetId])).rows[0];
    if (!asset || !["image/png", "image/jpeg", "image/webp"].includes(asset.content_type)) throw new HttpError(404, "Picture not found");
    const key = `v2|${worker.origin}|${asset.sha256}`;
    const result = await fetchPartGrid(worker, key, async () => readFile(await store.file(workspaceId, asset.storage_key)), {
      sha256: asset.sha256,
      onLoaded: picture => cacheAssetSha1(workspaceId, body.assetId, asset.storage_key, createHash("sha1").update(picture).digest("hex")),
    });
    if (!result.ok) throw new HttpError(result.status, result.message);
    return reply.type("image/png").header("Cache-Control", "private, max-age=86400").send(result.png);
  });
  app.post("/api/v1/workspaces/:workspaceId/picture-parts", async (request) => {
    const {workspaceId} = z.object({workspaceId: z.uuid()}).parse(request.params);
    await member(pool, request, workspaceId, "creator");
    const body = requestSchema.parse(request.body ?? {});
    /* The server picks the worker that can read pictures (it has TextGenerate and the vision model). */
    const worker = await visionWorker(pool, workspaceId);
    const picture = async (id: string) => {
      /* The part's crop is this project's; the material may be a library picture of any project (library-assets.ts). */
      const asset = await projectOrLibraryAsset<{storage_key: string; sha256: string; content_type: string}>(pool, workspaceId, body.projectId, id, "a.storage_key,a.sha256,a.content_type");
      if (!asset || !["image/png", "image/jpeg", "image/webp"].includes(asset.content_type)) return undefined;
      /* The vision model reads at most 512 px: a quarter of the picture tokens of a 1 MP picture, the same answer. */
      const bytes = await sharp(await readFile(await store.file(workspaceId, asset.storage_key))).resize(512, 512, {fit: "inside", withoutEnlargement: true}).png().toBuffer();
      return {bytes, mediaType: "image/png", sha256: asset.sha256 as string, scope: workspaceId};
    };
    const ask = async (id: string | undefined, kind: string, instruction: string, parse: (text: string) => string | undefined, tokens: number) => {
      const read = worker && id ? await picture(id) : undefined;
      return read && worker ? askPicture(worker, read, instruction, parse, `${workspaceId}|${worker.origin}|${kind}|${read.sha256}`, tokens) : undefined;
    };
    const [named, material] = await Promise.all([
      ask(body.partAssetId, body.whole ? "whole" : "part", body.whole ? WHOLE_INSTRUCTION : PART_INSTRUCTION, text => {const found = partFromAnswer(text); return found && JSON.stringify(found);}, 60),
      ask(body.materialAssetId, "material", MATERIAL_INSTRUCTION, materialFromAnswer, 40),
    ]);
    const part = named ? JSON.parse(named) as {part: string; object?: string; light?: string} : undefined;
    return {part: part?.part, object: part?.object, light: part?.light, material, source: worker ? "local" : "none"};
  });
}

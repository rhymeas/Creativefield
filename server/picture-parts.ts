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
import {pictureConceptsRoutes} from "./picture-concepts";

/* No example parts: "for a chair: seat cushion, backrest" made a small reader name a footballer's training vest
   "backrest" because a chair stood behind him (user 2026-12-11). The blue is a marker, not the part's colour. */
export const PART_INSTRUCTION = [
  "One area of this picture is tinted blue. The blue is only a marker laid over it, not its colour.",
  "Name exactly what lies under the blue tint in one to three plain English words, and name the object it belongs to.",
  "Look only at the tinted area and ignore whatever is around it or behind it. A garment someone wears is that garment, and its object is the person's outfit.",
  "Then describe the light on that area in at most twelve words: where it comes from, how soft it is, the shadows it casts.",
  /* The pieces the edit must keep: named in its words, so the material stays on the chosen part. */
  "Then list every other piece of that same object that is NOT tinted, above, below, inside and behind the tinted area, smallest pieces too (for example the collar, neck, rim, cuff, zip, sole, strap), each with its colour and material in at most five words. Look closely at what sits directly on top of the tinted area.",
  'Answer with JSON alone, in this form: {"part":"<what is tinted>","object":"<what it belongs to>","light":"<the light on it>","next_to":["<colour material name>"]}.',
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
export function partFromAnswer(answer: string): {part: string; object?: string; light?: string; next_to?: string[]} | undefined {
  let part = "", object = "", light: string | undefined, answered = false, nextTo: string[] = [];
  /* The instruction's form has placeholders in angle brackets: one copied back is no name. */
  const named = (value: unknown) => typeof value === "string" && /[<>]/.test(value) ? "" : value;
  const json = answer.match(/\{[\s\S]*\}/)?.[0];
  try {
    const parsed = json ? JSON.parse(json) : undefined;
    if (parsed && typeof parsed === "object") { answered = true; part = clean(named(parsed.part)); object = clean(named(parsed.object)); light = lightOf(named(parsed.light)); nextTo = piecesOf(parsed.next_to); }
  } catch { /* broken JSON: read below */ }
  /* A long list can be cut off at the token limit: the names before it still stand, the list is left out. */
  if (!answered && answer.trim().startsWith("{")) {
    const field = (name: string) => named(answer.match(new RegExp(`"${name}"\\s*:\\s*"([^"]*)"`))?.[1]);
    answered = true; part = clean(field("part")); object = clean(field("object")); light = lightOf(field("light"));
  }
  if (!part && !answered) part = clean(named(answer.split(/\r?\n/).map(line => line.trim()).find(Boolean)?.replace(/^.*?:\s*/, "")));
  if (!short(part)) return undefined;
  const keep = nextTo.filter(piece => piece !== part && piece !== object);
  return {part, ...(short(object) && object !== part ? {object} : {}), ...(light ? {light} : {}), ...(keep.length ? {next_to: keep} : {})};
}
/** The other pieces of the object as short names, at most eight; anything else in the list is left out. */
function piecesOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const pieces = value.map(piece => typeof piece === "string" && !/[<>]/.test(piece) ? clean(piece).replace(/^the /, "") : "")
    .filter(piece => piece.length >= 2 && piece.length <= 60 && piece.split(" ").length <= 7);
  return [...new Set(pieces)].slice(0, 8);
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
/** The part finder's answer version: raised whenever the finder answers differently for the same picture (2026-12-14:
 *  holes that show the surroundings stay open, holes.py), so answers kept on disk before are read again. */
export const PART_ANSWERS = 3;
export function partGridDiskPath(sha256: string, root = thumbsRoot()): string | undefined {
  if (!/^[a-f0-9]{64}$/i.test(sha256)) return undefined;
  return nodePath.join(root, "part-grids", `v${PART_ANSWERS}-${sha256.toLowerCase()}.png`);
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
  if (filePath) await writeCacheFile(filePath, png);
}
/* A picture's point answers are kept too (user 2026-12-10: "save it for those images so we don't re-analyse all the
   time"): the point is snapped to the centre of one of 128 x 128 cells (at most a 4 px shift on a 1024 picture), its
   answer is a small file beside the grid, read again by every later hover there, after a restart and in another tab.
   They live in the picture copy cache, so its size cap and least-recently-used sweep cover them (thumb-cache.ts). */
export const POINT_CELLS = 128;
export function pointCell(u: number, v: number) {
  const ix = Math.min(POINT_CELLS - 1, Math.max(0, Math.floor(u * POINT_CELLS))), iy = Math.min(POINT_CELLS - 1, Math.max(0, Math.floor(v * POINT_CELLS)));
  return {ix, iy, u: (ix + 0.5) / POINT_CELLS, v: (iy + 0.5) / POINT_CELLS};
}
/** Kept per workspace and worker too: one workspace's worker can never answer another's hover (`owner` is the
 *  workspace id and the worker's origin). */
export function pointDiskPath(sha256: string, ix: number, iy: number, owner: string, root = thumbsRoot()): string | undefined {
  if (!/^[a-f0-9]{64}$/i.test(sha256)) return undefined;
  const scope = createHash("sha256").update(owner).digest("hex").slice(0, 16);
  return nodePath.join(root, "part-grids", `p${PART_ANSWERS}-${scope}-${sha256.toLowerCase()}-${ix}-${iy}.png`);
}
/** Only a part map is kept: a PNG whose header says square, 256 to 2048 a side. */
export function looksLikePartMap(png: Buffer): boolean {
  if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47 || png.readUInt32BE(4) !== 0x0d0a1a0a || png.toString("latin1", 12, 16) !== "IHDR") return false;
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  return width === height && width >= 256 && width <= 2048;
}
async function writeCacheFile(filePath: string, png: Buffer): Promise<void> {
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
  await pictureConceptsRoutes(app, pool, store);
  /* Stage SAM 3.1 on a worker's GPU before a picture is read (a carry started, an edit just finished). The worker skips it
     while a render runs (202); nothing waits on the answer. */
  app.post("/api/v1/workspaces/:workspaceId/part-grid/warm", async (request) => {
    const {workspaceId} = z.object({workspaceId: z.uuid()}).parse(request.params);
    await member(pool, request, workspaceId, "creator");
    const {workerId, projectId, assetId} = z.object({workerId: z.uuid(), projectId: z.uuid().optional(), assetId: z.uuid().optional()}).strict().parse(request.body ?? {});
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
    /* With a picture: keep its encoding on the worker before the pointer arrives. A part map from a cache never reaches
       the worker, so the first resting point used to read the picture then (2-2.8 s, 2026-12-11). */
    if (assetId && projectId && response.status === 200) return {warm: true, encoded: await keepEncoded(workspaceId, projectId, assetId, worker)};
    return {warm: response.status === 200};
  });
  /** Reads a picture into the worker's kept encodings unless it already holds it; true when it holds it afterwards. */
  async function keepEncoded(workspaceId: string, projectId: string, assetId: string, worker: {origin: string; api_prefix: string}) {
    const asset = (await pool.query("SELECT storage_key,content_type FROM assets WHERE workspace_id=$1 AND project_id=$2 AND id=$3", [workspaceId, projectId, assetId])).rows[0];
    if (!asset || !["image/png", "image/jpeg", "image/webp"].includes(asset.content_type)) return false;
    let bytes: Buffer | undefined;
    const loadBytes = async () => bytes ??= await readFile(await store.file(workspaceId, asset.storage_key));
    const cachedKey = assetSha1.get(`${workspaceId}|${assetId}`);
    let key = cachedKey && cachedKey.storageKey === asset.storage_key ? cachedKey.sha1 : undefined;
    if (!key) {
      key = createHash("sha1").update(await loadBytes()).digest("hex");
      cacheAssetSha1(workspaceId, assetId, asset.storage_key, key);
    }
    const held = await askSidecar(worker, "/point", () => ({method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({key, x: 0.5, y: 0.5}), signal: AbortSignal.timeout(10_000), redirect: "error"}));
    if (held?.ok) return true;
    if (held?.status !== 404) return false;
    const picture = await loadBytes();
    const read = await askSidecar(worker, "/point-image?x=0.5&y=0.5", () => ({method: "POST", body: picture, headers: {"Content-Type": "application/octet-stream"}, signal: AbortSignal.timeout(30_000), redirect: "error"}));
    return !!read?.ok;
  }
  /* The object inside a rough box drawn with Quick select (user 2026-12-11: the pole in front of the tram, which a point
     missed): SAM's best mask for the box, one part, from the worker's kept encoding or a fresh read. */
  const boxSchema = z.object({projectId: z.uuid(), assetId: z.uuid(), workerId: z.uuid(), box: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)])}).strict();
  app.post("/api/v1/workspaces/:workspaceId/part-grid/box", async (request, reply) => {
    const {workspaceId} = z.object({workspaceId: z.uuid()}).parse(request.params);
    await member(pool, request, workspaceId, "creator");
    const body = boxSchema.parse(request.body ?? {});
    const [x0, y0, x1, y1] = body.box;
    if (!(x1 > x0 && y1 > y0)) throw new HttpError(400, "Draw a box around the object");
    const worker = (await pool.query("SELECT origin,api_prefix FROM workers WHERE workspace_id=$1 AND id=$2 AND enabled=true AND kind='local' AND inventory->'nodes' ? 'CreativeFieldPartGrid'", [workspaceId, body.workerId])).rows[0] as {origin: string; api_prefix: string} | undefined;
    if (!worker) throw new HttpError(404, "No worker here can find a picture's parts");
    const asset = (await pool.query("SELECT storage_key,content_type FROM assets WHERE workspace_id=$1 AND project_id=$2 AND id=$3", [workspaceId, body.projectId, body.assetId])).rows[0];
    if (!asset || !["image/png", "image/jpeg", "image/webp"].includes(asset.content_type)) throw new HttpError(404, "Picture not found");
    const picture = await readFile(await store.file(workspaceId, asset.storage_key));
    const query = new URLSearchParams({x0: String(x0), y0: String(y0), x1: String(x1), y1: String(y1)});
    const response = await askSidecar(worker, `/box-image?${query}`, () => ({method: "POST", body: picture, headers: {"Content-Type": "application/octet-stream"}, signal: AbortSignal.timeout(30_000), redirect: "error"}));
    if (response?.status === 404) throw new HttpError(404, "This worker cannot search a box");
    if (response?.status === 409) throw new HttpError(409, "The worker is busy");
    if (!response?.ok || response.headers.get("content-type") !== "image/png") throw new HttpError(502, "The worker could not find the object");
    return reply.type("image/png").header("X-Part-Kind", "box").send(Buffer.from(await response.arrayBuffer()));
  });
  /* The parts at one point (the pointer rests on a picture): the worker decodes SAM's three levels there from the
     picture's kept encoding (~0.1 s). A worker that no longer keeps it reads the picture again first. */
  async function pointSource(workspaceId: string, body: z.infer<typeof gridSchema>) {
    const worker = (await pool.query("SELECT origin,api_prefix FROM workers WHERE workspace_id=$1 AND id=$2 AND enabled=true AND kind='local' AND inventory->'nodes' ? 'CreativeFieldPartGrid'", [workspaceId, body.workerId])).rows[0] as {origin: string; api_prefix: string} | undefined;
    if (!worker) throw new HttpError(404, "No worker here can find a picture's parts");
    const asset = (await pool.query("SELECT storage_key,sha256,content_type FROM assets WHERE workspace_id=$1 AND project_id=$2 AND id=$3", [workspaceId, body.projectId, body.assetId])).rows[0];
    if (!asset || !["image/png", "image/jpeg", "image/webp"].includes(asset.content_type)) throw new HttpError(404, "Picture not found");
    return {worker, asset};
  }
  const coordinate = z.number().min(0).lt(1);
  const previewSchema = gridSchema.extend({at: z.tuple([coordinate, coordinate]).optional()});
  app.post("/api/v1/workspaces/:workspaceId/part-grid/preview", async (request, reply) => {
    const {workspaceId} = z.object({workspaceId: z.uuid()}).parse(request.params);
    await member(pool, request, workspaceId, "creator");
    const body = previewSchema.parse(request.body ?? {});
    const {worker, asset} = await pointSource(workspaceId, body);
    // A preview is expendable. Never trigger normal retry, disk writes or
    // queued inference, including when an older worker lacks this endpoint.
    reply.header("Cache-Control", "no-store");
    const side = await sidecarOf(worker);
    if (!side) return reply.code(204).send();
    const query = body.at ? `?x=${body.at[0]}&y=${body.at[1]}` : "";
    const response = await fetch(`${side}/preview${query}`, {
      method: "POST", body: await readFile(await store.file(workspaceId, asset.storage_key)),
      headers: {"Content-Type": "application/octet-stream"}, signal: AbortSignal.timeout(1200), redirect: "error",
    }).catch(() => undefined);
    if (response?.status !== 200 || response.headers.get("X-Part-Kind") !== "preview" ||
        response.headers.get("content-type") !== "image/png") return reply.code(204).send();
    const png = Buffer.from(await response.arrayBuffer());
    if (png.length > 4 * 1024 * 1024 || !looksLikePartMap(png)) return reply.code(204).send();
    return reply.type("image/png").header("X-Part-Kind", "preview").send(png);
  });

  const pointSchema = z.object({projectId: z.uuid(), assetId: z.uuid(), workerId: z.uuid(), u: z.number().min(0).lt(1), v: z.number().min(0).lt(1), cacheOk: z.boolean().optional()}).strict();
  app.post("/api/v1/workspaces/:workspaceId/part-grid/point", async (request, reply) => {
    const {workspaceId} = z.object({workspaceId: z.uuid()}).parse(request.params);
    await member(pool, request, workspaceId, "creator");
    const body = pointSchema.parse(request.body ?? {});
    const {worker, asset} = await pointSource(workspaceId, body);
    const gridKey = `v${PART_ANSWERS}|${worker.origin}|${asset.sha256}`;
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
    const cell = pointCell(body.u, body.v), pointPath = typeof asset.sha256 === "string" ? pointDiskPath(asset.sha256, cell.ix, cell.iy, `${workspaceId}|${worker.origin}`) : undefined;
    const kept = pointPath ? await readFile(pointPath).catch(() => undefined) : undefined;
    if (kept && pointPath) { markUsed(pointPath); return reply.type("image/png").header("X-Part-Kind", "point").header("X-Part-Kept", "1").send(kept); }
    const cachedKey = assetSha1.get(`${workspaceId}|${body.assetId}`);
    let key = cachedKey && cachedKey.storageKey === asset.storage_key ? cachedKey.sha1 : undefined;
    if (!key) {
      key = createHash("sha1").update(await loadBytes()).digest("hex");
      cacheAssetSha1(workspaceId, body.assetId, asset.storage_key, key);
    }
    const ask = () => askSidecar(worker, "/point", () => ({method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({key, x: cell.u, y: cell.v}), signal: AbortSignal.timeout(10_000), redirect: "error"}));
    let response = await ask();
    if (response?.status === 404) {
      const picture = await loadBytes();
      response = await askSidecar(worker, `/point-image?x=${encodeURIComponent(String(cell.u))}&y=${encodeURIComponent(String(cell.v))}`, () => ({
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
    const png = Buffer.from(await response.arrayBuffer());
    if (pointPath && png.length <= 4 * 1024 * 1024 && looksLikePartMap(png)) void writeCacheFile(pointPath, png).catch(() => {});
    return reply.type("image/png").header("X-Part-Kind", "point").send(png);
  });
  app.post("/api/v1/workspaces/:workspaceId/part-grid", async (request, reply) => {
    const {workspaceId} = z.object({workspaceId: z.uuid()}).parse(request.params);
    await member(pool, request, workspaceId, "creator");
    const body = gridSchema.parse(request.body ?? {});
    const worker = (await pool.query("SELECT origin,api_prefix FROM workers WHERE workspace_id=$1 AND id=$2 AND enabled=true AND kind='local' AND inventory->'nodes' ? 'CreativeFieldPartGrid'", [workspaceId, body.workerId])).rows[0] as {origin: string; api_prefix: string} | undefined;
    if (!worker) throw new HttpError(404, "No worker here can find a picture's parts");
    const asset = (await pool.query("SELECT storage_key,sha256,content_type FROM assets WHERE workspace_id=$1 AND project_id=$2 AND id=$3", [workspaceId, body.projectId, body.assetId])).rows[0];
    if (!asset || !["image/png", "image/jpeg", "image/webp"].includes(asset.content_type)) throw new HttpError(404, "Picture not found");
    const key = `v${PART_ANSWERS}|${worker.origin}|${asset.sha256}`;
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
      ask(body.partAssetId, body.whole ? "whole" : "part", body.whole ? WHOLE_INSTRUCTION : PART_INSTRUCTION, text => {const found = partFromAnswer(text); return found && JSON.stringify(found);}, body.whole ? 60 : 160),
      ask(body.materialAssetId, "material", MATERIAL_INSTRUCTION, materialFromAnswer, 40),
    ]);
    const part = named ? JSON.parse(named) as {part: string; object?: string; light?: string; next_to?: string[]} : undefined;
    return {part: part?.part, object: part?.object, light: part?.light, next_to: part?.next_to, material, source: worker ? "local" : "none"};
  });
}

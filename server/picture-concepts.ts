/* Word search on a picture: "person", "wheel", "text" answered as masks by the worker's part grid sidecar
   (scripts/part-grid/concepts.py, a warm sam3.cpp process: the picture is read once, then about 0.2 s per word).
   Decompose, quick select and the canvas material drop ask here instead of one queued SAM 3 run per word.
   The masks are kept as intermediate assets, so callers load them like a run's outputs. A worker without the word
   search answers 404, and callers then keep their queued route. */
import {readFile} from "node:fs/promises";
import {Readable} from "node:stream";
import {randomUUID} from "node:crypto";
import sharp from "sharp";
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError, member} from "./auth";
import type {DiskStore} from "./storage";
import {askSidecar} from "./picture-parts";
import {pictureQuickRoutes} from "./picture-quick";

const PICTURES = ["image/png", "image/jpeg", "image/webp"];
const WORDS_TIMEOUT_MS = 90_000;

/** Each prompt is asked whole, as the queued SAM 3 route asks it: "main subject, foreground object, person" found the
 *  one player on a football bench, while its words alone found 18 spectators and 6 seats (2026-12-11). */
export function conceptWords(prompts: readonly string[]): string[] {
  const words = prompts.map(prompt => prompt.trim().replace(/\s+/g, " ")).filter(Boolean);
  return [...new Set(words)].slice(0, 16);
}

type Found = {score?: number; box?: number[]; mask: string};

const findArea = (one: {box?: number[]}) => one.box?.length === 4 ? Math.max(0, one.box[2] - one.box[0]) * Math.max(0, one.box[3] - one.box[1]) : 0;
/** How prominent one find is: its score, weighed by its size. */
export const findWeight = (one: {score?: number; box?: number[]}) => (one.score ?? 0) * Math.sqrt(findArea(one));

/** A comma list ("main subject, foreground object, person") that finds nothing as a whole is asked word by word; of
 *  those answers only the main subject stays: the strongest large find, plus finds of similar size and score. The
 *  whole list found nothing on a copper car on white while "foreground object" found the car (0.36); "person" alone
 *  found the player at 0.94 and 17 small spectators behind him (2026-12-11). */
export function mainSubject<T extends {score?: number; box?: number[]}>(found: readonly T[]): T[] {
  const best = [...found].sort((a, b) => findWeight(b) - findWeight(a))[0];
  if (!best) return [];
  return found.filter(one => one === best || (findArea(one) >= 0.3 * findArea(best) && (one.score ?? 0) >= 0.7 * (best.score ?? 0)));
}
/** The sidecar's answer as {word, found} rows; anything else is no answer. */
export function conceptsFromAnswer(answer: unknown): {prompt: string; found: Found[]}[] | undefined {
  const rows = (answer as {concepts?: unknown})?.concepts;
  if (!Array.isArray(rows)) return undefined;
  return rows.filter(row => row && typeof row.prompt === "string" && Array.isArray(row.found)).map(row => ({
    prompt: row.prompt,
    found: (row.found as Found[]).filter(one => typeof one?.mask === "string" && one.mask.length > 0),
  }));
}

/** The word search on picture bytes: each word's instance masks, asked of a worker that has it (the preferred one
 *  first). Throws 404 when none has it and 502 when it does not answer. */
export async function searchPictureWords(pool: Pool, workspaceId: string, asked: {
  workerId?: string; prompts: readonly string[]; threshold?: number; picture: () => Promise<Buffer>; signal?: AbortSignal;
}) {
  const workers = (await pool.query(
    "SELECT origin,api_prefix FROM workers WHERE workspace_id=$1 AND enabled=true AND kind='local' AND inventory->'nodes' ? 'CreativeFieldPartGrid' ORDER BY (id=$2::uuid) IS TRUE DESC",
    [workspaceId, asked.workerId ?? null],
  )).rows as {origin: string; api_prefix: string}[];
  if (!workers.length) throw new HttpError(404, "No worker here has the word search");
  const picture = await asked.picture();
  const words = conceptWords(asked.prompts);
  const ask = async (prompts: string[]) => {
    const query = new URLSearchParams({prompts: prompts.join("|"), threshold: String(asked.threshold ?? 0.35)});
    const response = await askSidecar(workers[0], `/concepts?${query}`, () => ({
      method: "POST", body: picture, headers: {"Content-Type": "application/octet-stream"},
      signal: asked.signal ?? AbortSignal.timeout(WORDS_TIMEOUT_MS), redirect: "error",
    }));
    if (response?.status === 404) throw new HttpError(404, "No worker here has the word search");
    const answered = response?.ok ? conceptsFromAnswer(await response.json().catch(() => undefined)) : undefined;
    if (!answered) throw new HttpError(502, "The word search did not answer");
    return answered;
  };
  const rows = await ask(words);
  for (const row of rows) {
    const parts = row.found.length ? [] : conceptWords(row.prompt.split(","));
    if (parts.length > 1) row.found = mainSubject((await ask(parts)).flatMap(part => part.found));
  }
  return {picture, words, rows};
}

const bodySchema = z.object({
  projectId: z.uuid().optional(), assetId: z.uuid(), workerId: z.uuid().optional(),
  prompts: z.array(z.string().min(1).max(120)).min(1).max(16),
  threshold: z.number().min(0.05).max(0.95).optional(),
  /** One mask holding every instance of every word (a black one when nothing is found), instead of one per instance. */
  union: z.boolean().optional(),
}).strict();

export async function pictureConceptsRoutes(app: FastifyInstance, pool: Pool, store: DiskStore) {
  await pictureQuickRoutes(app, pool, store); // warm edges and fill ask the same sidecar
  app.post("/api/v1/workspaces/:workspaceId/part-grid/concepts", async request => {
    const {workspaceId} = z.object({workspaceId: z.uuid()}).parse(request.params);
    const user = await member(pool, request, workspaceId, "creator");
    const body = bodySchema.parse(request.body ?? {});
    const asset = (await pool.query("SELECT project_id,storage_key,content_type FROM assets WHERE workspace_id=$1 AND id=$2 AND ($3::uuid IS NULL OR project_id=$3)", [workspaceId, body.assetId, body.projectId ?? null])).rows[0];
    if (!asset || !PICTURES.includes(asset.content_type)) throw new HttpError(404, "Picture not found");
    const {picture, words, rows} = await searchPictureWords(pool, workspaceId, {
      workerId: body.workerId, prompts: body.prompts, threshold: body.threshold,
      picture: async () => readFile(await store.file(workspaceId, asset.storage_key)),
    });

    const save = async (png: Buffer, name: string, metadata: Record<string, unknown>) => {
      const id = randomUUID();
      const saved = await store.put(workspaceId, Readable.from(png), id);
      await pool.query(
        "INSERT INTO assets(id,workspace_id,project_id,parent_id,name,media_type,content_type,storage_key,sha256,bytes,created_by,metadata) VALUES($1,$2,$3,$4,$5,'mask','image/png',$6,$7,$8,$9,$10)",
        [id, workspaceId, asset.project_id, body.assetId, name, saved.key, saved.sha256, saved.bytes, user.id, JSON.stringify({intermediate: true, ...metadata})],
      );
      return id;
    };
    const found = rows.flatMap(row => row.found.map(one => ({prompt: row.prompt, score: one.score, box: one.box, png: Buffer.from(one.mask, "base64")})));
    if (body.union) {
      const {width = 1, height = 1} = await sharp(picture).metadata();
      const layers = await Promise.all(found.map(async one => ({input: await sharp(one.png).resize(width, height, {fit: "fill"}).toColourspace("b-w").png().toBuffer(), blend: "lighten" as const})));
      const union = await sharp({create: {width, height, channels: 3, background: "#000"}}).composite(layers).toColourspace("b-w").png().toBuffer();
      return {union: await save(union, `Found: ${words.join(", ")}`.slice(0, 200), {concepts: words}), found: found.length};
    }
    const masks = [];
    for (const one of found) masks.push({prompt: one.prompt, score: one.score, box: one.box, assetId: await save(one.png, `Found: ${one.prompt}`.slice(0, 200), {concept: one.prompt, score: one.score})});
    return {masks};
  });
}

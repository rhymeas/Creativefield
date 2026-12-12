/* Warm edges and fill for the layer split: BiRefNet's soft edges and LaMa's fill answered by the worker's
   part grid sidecar (scripts/part-grid/quick_edit.py, a helper that keeps both small models loaded), about 0.4 s each
   instead of a 4-5 s queued run. Same loaders, code and files as the bg-remove-birefnet and remove-lama workflows.
   The results are kept as intermediate assets, so callers load them like a run's outputs. The sidecar answers 503
   while its helper starts and 404 where neither model is installed; callers then run their queued workflow.
   A matte may name a `box` of the stored picture: it is cut here (about 20 ms) instead of the browser encoding and
   uploading a crop of its own (about 1 s for a photo,). */
import {readFile} from "node:fs/promises";
import {Readable} from "node:stream";
import {randomUUID} from "node:crypto";
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import sharp from "sharp";
import {z} from "zod";
import {HttpError, member} from "./auth";
import type {DiskStore} from "./storage";
import {askSidecar} from "./picture-parts";

const PICTURES = ["image/png", "image/jpeg", "image/webp"];
const QUICK_TIMEOUT_MS = 45_000;
/** A sidecar that is down is not waited for: the queued workflow is the answer then. */
const SIDECAR_RECOVERY_MS = 2_000;

const bodySchema = z.object({
  assetId: z.uuid().optional(), maskId: z.uuid().optional(), workerId: z.uuid().optional(),
  box: z.object({x: z.number().int().min(0), y: z.number().int().min(0), w: z.number().int().min(1), h: z.number().int().min(1)}).strict().optional(),
}).strict();

/** The box of a stored picture as its own PNG, quickly packed: it only travels to the worker on this computer. The
 *  picture is turned upright first, as the browser shows it (a phone photo's rotation mark), so the box matches. */
export async function cutBox(bytes: Buffer, box: {x: number; y: number; w: number; h: number}): Promise<Buffer> {
  const {width = 0, height = 0, orientation = 1} = await sharp(bytes).metadata();
  const [wide, high] = orientation >= 5 ? [height, width] : [width, height];
  if (box.x + box.w > wide || box.y + box.h > high) throw new HttpError(400, "The box lies outside the picture");
  return sharp(bytes).rotate().extract({left: box.x, top: box.y, width: box.w, height: box.h}).png({compressionLevel: 1}).toBuffer();
}

export async function pictureQuickRoutes(app: FastifyInstance, pool: Pool, store: DiskStore) {
  app.post("/api/v1/workspaces/:workspaceId/part-grid/quick/:verb", async request => {
    const {workspaceId, verb} = z.object({workspaceId: z.uuid(), verb: z.enum(["matte", "fill", "warm"])}).parse(request.params);
    const user = await member(pool, request, workspaceId, "creator");
    const body = bodySchema.parse(request.body ?? {});
    if (verb === "fill" && !body.maskId) throw new HttpError(400, "A fill needs a mask");
    if (verb !== "matte" && body.box) throw new HttpError(400, "Only a matte takes a box");
    const workers = (await pool.query(
      "SELECT origin,api_prefix FROM workers WHERE workspace_id=$1 AND enabled=true AND kind='local' AND inventory->'nodes' ? 'CreativeFieldPartGrid' ORDER BY (id=$2::uuid) IS TRUE DESC",
      [workspaceId, body.workerId ?? null],
    )).rows as {origin: string; api_prefix: string}[];
    if (!workers.length) throw new HttpError(404, "No worker here has warm edges or fill");
    const picture = async (id: string) => {
      const row = (await pool.query("SELECT project_id,storage_key,content_type FROM assets WHERE workspace_id=$1 AND id=$2", [workspaceId, id])).rows[0];
      if (!row || !PICTURES.includes(row.content_type)) throw new HttpError(404, "Picture not found");
      return {projectId: row.project_id as string | null, bytes: await readFile(await store.file(workspaceId, row.storage_key))};
    };
    const send = (init: () => RequestInit) => askSidecar(workers[0], `/quick/${verb}`, init, {timeoutMs: SIDECAR_RECOVERY_MS});
    const answer = (response: Response | undefined) => {
      if (response?.status === 404) throw new HttpError(404, "No worker here has warm edges or fill");
      if (!response?.ok) throw new HttpError(503, "Warm edges and fill are not ready");
      return response;
    };
    if (verb === "warm") {
      answer(await send(() => ({method: "POST", signal: AbortSignal.timeout(5_000), redirect: "error"})));
      return {ok: true};
    }
    if (!body.assetId) throw new HttpError(400, "A picture is needed");
    const source = await picture(body.assetId);
    if (body.box) source.bytes = await cutBox(source.bytes, body.box);
    const mask = verb === "fill" ? await picture(body.maskId!) : null;
    const payload = (): RequestInit => {
      if (!mask) return {body: source.bytes, headers: {"Content-Type": "application/octet-stream"}};
      const form = new FormData();
      form.append("picture", new Blob([source.bytes]), "picture");
      form.append("mask", new Blob([mask.bytes]), "mask");
      return {body: form};
    };
    const png = Buffer.from(await answer(await send(() => ({method: "POST", ...payload(), signal: AbortSignal.timeout(QUICK_TIMEOUT_MS), redirect: "error"}))).arrayBuffer());
    const id = randomUUID();
    const saved = await store.put(workspaceId, Readable.from(png), id);
    await pool.query(
      "INSERT INTO assets(id,workspace_id,project_id,parent_id,name,media_type,content_type,storage_key,sha256,bytes,created_by,metadata) VALUES($1,$2,$3,$4,$5,'image','image/png',$6,$7,$8,$9,$10)",
      [id, workspaceId, source.projectId, body.assetId, verb === "matte" ? "Soft edges" : "Filled", saved.key, saved.sha256, saved.bytes, user.id, JSON.stringify({intermediate: true, quick: verb})],
    );
    return {assetId: id};
  });
}

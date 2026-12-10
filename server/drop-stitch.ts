/** A material drop's stitched result becomes its run's result (Simple chat, user brief 2026-12-02: "the same guided
 *  stitch for Simple chat"). The browser stitches the model's frame back into the picture with the part's mask as a guide
 *  (src/team/canvas/material-drop.ts stitchDrop); this route puts that picture in front of the run's own output, as a
 *  chained upscale does, so the chat shows the stitched picture. The raw frame stays (kept, out of the Library); the
 *  stitched picture takes over the run's generation details. A run is stitched once. */
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError, member} from "./auth";
import {transaction} from "./db";

type StitchRun = {state: string; created_by: string; project_id: string; output_ids: unknown; invocation: {inputs?: Record<string, unknown>; cropEdit?: boolean} | null; stitched: boolean};
type StitchAsset = {project_id: string; content_type: string; created_by: string; media_type: string};

/** Why this picture cannot become this run's result, or undefined when it can. */
export function stitchRefusal(run: StitchRun | undefined, asset: StitchAsset | undefined, assetId: string, userId: string): string | undefined {
  if (!run) return "Run not found";
  /* Only the person who dropped the material stitches its result: nobody else's picture becomes their run's result. */
  if (run.created_by !== userId) return "Only your own drop can be stitched";
  if (run.state !== "succeeded") return "The drop has not finished";
  /* A masked edit carries its mask; a model without a mask input (manifest `mask: "crop"`) carries the server's cropEdit mark. */
  if (typeof run.invocation?.inputs?.edit_mask !== "string" && run.invocation?.cropEdit !== true) return "Only a material drop's result can be stitched";
  if (run.stitched) return "This drop is stitched already";
  const outputs = Array.isArray(run.output_ids) ? run.output_ids : [];
  if (!outputs.length || outputs.includes(assetId)) return "The stitched picture must be new";
  if (!asset) return "Picture not found";
  if (asset.project_id !== run.project_id) return "The picture belongs to another project";
  if (asset.media_type !== "image" || !["image/png", "image/jpeg", "image/webp"].includes(asset.content_type)) return "Only a picture can be stitched";
  if (asset.created_by !== userId) return "Only your own picture can be stitched";
  return undefined;
}

export async function dropStitchRoutes(app: FastifyInstance, pool: Pool) {
  app.post("/api/v1/workspaces/:workspaceId/runs/:id/stitched", async (request) => {
    const {workspaceId, id} = z.object({workspaceId: z.uuid(), id: z.uuid()}).parse(request.params);
    const {assetId} = z.object({assetId: z.uuid()}).strict().parse(request.body ?? {});
    const principal = await member(pool, request, workspaceId, "creator");
    return transaction(pool, async (client) => {
      const run = (await client.query<StitchRun>(`SELECT state,created_by,project_id,output_ids,invocation,
        EXISTS(SELECT 1 FROM run_events e WHERE e.workspace_id=r.workspace_id AND e.run_id=r.id AND e.detail ? 'stitchedAssetId') AS stitched
        FROM runs r WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE`, [workspaceId, id])).rows[0];
      const asset = (await client.query<StitchAsset>("SELECT project_id,content_type,created_by,media_type FROM assets WHERE workspace_id=$1 AND id=$2", [workspaceId, assetId])).rows[0];
      const refusal = stitchRefusal(run, asset, assetId, principal.id);
      if (refusal) throw new HttpError(refusal === "Run not found" ? 404 : refusal.startsWith("Only your own") ? 403 : 409, refusal);
      const raw = (run!.output_ids as string[])[0];
      await client.query(`UPDATE assets SET metadata=(metadata-'intermediate')||jsonb_build_object('stitchedFrom',$3::text)
        ||COALESCE((SELECT jsonb_build_object('generation',r.metadata->'generation') FROM assets r WHERE r.workspace_id=$1 AND r.id=$3::uuid AND r.metadata ? 'generation'),'{}'::jsonb)
        WHERE workspace_id=$1 AND id=$2`, [workspaceId, assetId, raw]);
      await client.query("UPDATE assets SET metadata=metadata||'{\"intermediate\":true}'::jsonb WHERE workspace_id=$1 AND id=$2", [workspaceId, raw]);
      await client.query("UPDATE runs SET output_ids=$1::jsonb||output_ids,updated_at=now() WHERE workspace_id=$2 AND id=$3", [JSON.stringify([assetId]), workspaceId, id]);
      await client.query("INSERT INTO run_events(workspace_id,run_id,state,detail) VALUES($1,$2,'succeeded',$3)", [workspaceId, id, JSON.stringify({stitchedAssetId: assetId})]);
      return {runId: id, outputIds: [assetId, ...(run!.output_ids as string[])]};
    });
  });
}

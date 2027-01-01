/** What a paired phone may look at (, slice 2): its person's projects, library, runs and their files, from
 *  one workspace. Reads only, with the studio's own library and run queries, and only the fields the phone shows. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { HttpError } from "./auth";
import type { DiskStore } from "./storage";
import type { Device } from "./phone-door-store";
import { assetContentQuery, listLibraryAssets, sendAssetContent } from "./resources";
import { listRuns } from "./run-list";

const base = "/api/v1/workspaces/:workspaceId";
/** Uploads are limited to these already; anything else is handed over as a plain file, never as a page. */
const MEDIA = /^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm|quicktime)|audio\/(mpeg|wav|x-wav|ogg|mp4|flac)|model\/gltf-binary)$/;

export function phoneReadRoutes(door: FastifyInstance, pool: Pool, store: DiskStore, deviceOf: (request: FastifyRequest) => Device) {
  const scope = z.object({ workspaceId: z.uuid() });
  /* The gate proved the phone; this proves the workspace in the address is the phone's own. */
  const own = (request: FastifyRequest) => {
    const { workspaceId } = scope.parse(request.params);
    if (workspaceId !== deviceOf(request).workspaceId) throw new HttpError(404, "Not found");
    return workspaceId;
  };
  door.get("/api/v1/phone/me", async request => ({ workspaceId: deviceOf(request).workspaceId, role: "viewer" }));
  door.get(`${base}/projects`, async request =>
    (await pool.query("SELECT id,name FROM projects WHERE workspace_id=$1 ORDER BY updated_at DESC", [own(request)])).rows);
  door.get(`${base}/assets`, async request => {
    const workspaceId = own(request);
    const query = z.object({ projectId: z.uuid().optional(), cursor: z.string().max(512).optional(), limit: z.coerce.number().int().min(1).max(100).default(60) }).strict().parse(request.query);
    const { items, nextCursor } = await listLibraryAssets(pool, workspaceId, { ...query, includeDocumentBitmaps: false });
    return { nextCursor, items: items.map(({ id, project_id, name, media_type, content_type, created_at }) => ({ id, project_id, name, media_type, content_type, created_at })) };
  });
  door.get(`${base}/assets/:id/content`, async (request, reply) => {
    const workspaceId = own(request), { id } = z.object({ id: z.uuid() }).parse(request.params);
    return sendAssetContent(pool, store, workspaceId, id, assetContentQuery.parse(request.query), request, reply);
  });
  door.get(`${base}/runs`, async request => {
    const workspaceId = own(request), { projectId } = z.object({ projectId: z.uuid().optional() }).strict().parse(request.query);
    const runs = await listRuns(pool, workspaceId, { projectId });
    const titles = new Map((await pool.query("SELECT r.id,v.manifest->>'title' AS title FROM runs r JOIN workflow_revisions v ON v.workspace_id=r.workspace_id AND v.id=r.workflow_revision_id WHERE r.workspace_id=$1 AND r.id=ANY($2::uuid[])", [workspaceId, runs.map(run => run.id)])).rows.map(row => [row.id, row.title as string | null]));
    return runs.map(run => ({ id: run.id, title: titles.get(run.id) ?? run.capability_id, state: run.state, created_at: run.created_at, output_ids: run.output_ids, output_content_type: run.output_content_type }));
  });
  /* Private files and lists are never kept by the phone or anything between: removing the phone ends what it can see. */
  door.addHook("onSend", async (request, reply, payload) => {
    if (request.url.startsWith("/api/")) {
      reply.header("Cache-Control", "private, no-store");
      reply.header("Content-Security-Policy", "default-src 'none'; sandbox; frame-ancestors 'none'");
      const type = String(reply.getHeader("content-type") ?? "").split(";")[0];
      if (request.url.includes("/content") && reply.statusCode < 300 && !MEDIA.test(type)) reply.header("Content-Type", "application/octet-stream");
    } else if (request.url.startsWith("/assets/")) reply.header("Cache-Control", "private, max-age=31536000, immutable");
    return payload;
  });
}

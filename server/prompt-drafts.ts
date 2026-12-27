import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {hashToken} from "./crypto";
import {HttpError, member} from "./auth";
import {sessionToken} from "./session-cookie";

const base = "/api/v1/workspaces/:workspaceId/projects/:projectId/prompt-drafts/:place";
const params = z.object({workspaceId: z.uuid(), projectId: z.uuid(), place: z.enum(["video", ...["create", "angles", "relight", "edit", "upscale", "cutout"].map(tab => `image.${tab}`)])});
const body = z.object({prompt: z.string().max(20000)}).strict();

/** One person's unsent prompt per project and place. An empty prompt removes it. */
export async function promptDraftRoutes(app: FastifyInstance, pool: Pool) {
  app.get(base, async request => {
    const {workspaceId, projectId, place} = params.parse(request.params);
    const user = await member(pool, request, workspaceId);
    const row = (await pool.query<{prompt: string}>(
      "SELECT prompt FROM prompt_drafts WHERE workspace_id=$1 AND user_id=$2 AND project_id=$3 AND place=$4",
      [workspaceId, user.id, projectId, place],
    )).rows[0];
    return {prompt: row?.prompt ?? ""};
  });

  app.put(base, async request => {
    const {workspaceId, projectId, place} = params.parse(request.params);
    const user = await member(pool, request, workspaceId, "creator");
    const {prompt} = body.parse(request.body);
    const key = [workspaceId, user.id, projectId, place];
    if (!prompt.trim()) {
      await pool.query("DELETE FROM prompt_drafts WHERE workspace_id=$1 AND user_id=$2 AND project_id=$3 AND place=$4", key);
    } else {
      /* The session row is read and held in the same statement: a save that arrives with or after the logout writes
         nothing, and a logout waits for a save already under way before it removes the drafts. */
      const saved = await pool.query(
        `INSERT INTO prompt_drafts (workspace_id, user_id, project_id, place, prompt)
         SELECT $1,$2,$3,$4,$5 FROM projects p, sessions s
         WHERE p.workspace_id=$1 AND p.id=$3 AND s.token_hash=$6 AND s.expires_at>now() FOR SHARE OF s
         ON CONFLICT (workspace_id, user_id, project_id, place) DO UPDATE SET prompt=EXCLUDED.prompt, updated_at=now()`,
        [...key, prompt, hashToken(sessionToken(request)!)],
      );
      if (!saved.rowCount) throw new HttpError(404, "Project or session not found");
    }
    return {prompt: prompt.trim() ? prompt : ""};
  });
}

/** Signing out takes the person's unsent words with it. Call it after the session ended; a failure is only logged. */
export async function forgetPromptDrafts(pool: Pool, userId: string) {
  await pool.query("DELETE FROM prompt_drafts WHERE user_id=$1", [userId])
    .catch(error => console.warn(`[prompt-drafts] Drafts were not removed at sign-out: ${(error as Error).message}`));
}

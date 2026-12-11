import type {FastifyInstance} from "fastify";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {HttpError,member} from "./auth";
import {newId} from "./crypto";
import {listRuns} from "./run-list";

/* Simple mode chat: a thread is a thin record over runs (runs.thread_id); there are no messages. */
const base="/api/v1/workspaces/:workspaceId/threads";
const ws=z.object({workspaceId:z.uuid()}),item=ws.extend({id:z.uuid()});
const columns="id,workspace_id,project_id,created_by,title,kind,created_at,updated_at,archived_at";
/* kind: a Simple mode chat, or a Canvas mode board (, document routes in server/boards.ts). */
const kind=z.enum(["chat","board"]);
const title=z.string().transform(value=>value.trim().slice(0,120).trim()).refine(value=>value.length>0,"A chat needs a title");

/** Called inside the run-admission transaction, after the run is inserted: files the run under its thread.
 *  A thread from another workspace or project, or an archived one, throws and rolls the run back. */
export async function linkThread<T extends {id:string;project_id:string;created_by?:string}>(client:PoolClient,workspaceId:string,threadId:string|undefined,run:T):Promise<T&{thread_id?:string}>{
  if(!threadId)return run;
  const thread=(await client.query("SELECT project_id,archived_at,kind,created_by FROM threads WHERE workspace_id=$1 AND id=$2 FOR UPDATE",[workspaceId,threadId])).rows[0];
  if(!thread)throw new HttpError(400,"That chat does not exist in this workspace.");
  /* A board is a thread too. Making something on a board that was archived while it stayed open brings it back
     (user 2026-12-10: "The canvas could not do that" on an open board archived elsewhere); a chat still refuses. */
  const what=thread.kind==="board"?"board":"chat";
  /* Only the board's own maker brings it back, the same person PATCH lets un-archive it; anyone else is refused. */
  if(thread.archived_at&&(what==="chat"||!run.created_by||run.created_by!==thread.created_by))throw new HttpError(400,`That ${what} is archived. ${what==="board"?"Open another board":"Start a new one"} or restore it first.`);
  if(thread.project_id!==run.project_id)throw new HttpError(400,`That ${what} belongs to a different project.`);
  if(thread.archived_at)await client.query("UPDATE threads SET archived_at=NULL WHERE workspace_id=$1 AND id=$2",[workspaceId,threadId]);
  await client.query("UPDATE runs SET thread_id=$3 WHERE workspace_id=$1 AND id=$2",[workspaceId,run.id,threadId]);
  await client.query("UPDATE threads SET updated_at=now() WHERE workspace_id=$1 AND id=$2",[workspaceId,threadId]);
  return {...run,thread_id:threadId};
}

export async function threadRoutes(app:FastifyInstance,pool:Pool){
  const find=async(workspaceId:string,id:string)=>{
    const row=(await pool.query(`SELECT ${columns} FROM threads WHERE workspace_id=$1 AND id=$2`,[workspaceId,id])).rows[0];
    if(!row)throw new HttpError(404,"Chat not found");return row;
  };
  app.get(base,async request=>{
    const {workspaceId}=ws.parse(request.params);await member(pool,request,workspaceId);
    const query=z.object({projectId:z.uuid().optional(),q:z.string().max(200).optional(),kind:kind.default("chat")}).strict().parse(request.query),text=query.q?.trim().toLowerCase();
    const pattern=text?`%${text.replace(/[\\%_]/g,"\\$&")}%`:null;
    /* active: a run of this chat is still being made, so the sidebar can show that work is going on in it. */
    return (await pool.query(`SELECT ${columns},EXISTS(SELECT 1 FROM runs r WHERE r.thread_id=t.id AND r.workspace_id=t.workspace_id AND r.deleted_at IS NULL
      AND r.state IN ('pending','submitting','submission_unknown','queued','running','cancel_requested')) AS active,
      /* A board's last four pictures, for its card on the Canvas home. */
      CASE WHEN t.kind='board' THEN ARRAY(SELECT e.i->>'assetId' FROM jsonb_array_elements(COALESCE(t.board->'items','[]'::jsonb)) WITH ORDINALITY AS e(i,n)
        WHERE e.i->>'kind'='image' AND e.i->>'assetId' IS NOT NULL ORDER BY e.n DESC LIMIT 4) END AS previews FROM threads t WHERE t.workspace_id=$1 AND t.kind=$4 AND t.archived_at IS NULL AND ($2::uuid IS NULL OR t.project_id=$2)
      AND ($3::text IS NULL OR lower(t.title) LIKE $3 OR EXISTS(SELECT 1 FROM runs r WHERE r.thread_id=t.id AND r.workspace_id=t.workspace_id AND r.deleted_at IS NULL AND lower(r.invocation->'controls'->>'prompt') LIKE $3))
      ORDER BY t.updated_at DESC,t.id LIMIT 200`,[workspaceId,query.projectId??null,pattern,query.kind])).rows;
  });
  app.post(base,async (request,reply)=>{
    const {workspaceId}=ws.parse(request.params),user=await member(pool,request,workspaceId,"creator");
    const body=z.object({projectId:z.uuid(),title,kind:kind.default("chat")}).strict().parse(request.body);
    if(!(await pool.query("SELECT 1 FROM projects WHERE workspace_id=$1 AND id=$2",[workspaceId,body.projectId])).rowCount)throw new HttpError(404,"Project not found");
    reply.code(201);
    return (await pool.query(`INSERT INTO threads(id,workspace_id,project_id,created_by,title,kind) VALUES($1,$2,$3,$4,$5,$6) RETURNING ${columns}`,[newId(),workspaceId,body.projectId,user.id,body.title,body.kind])).rows[0];
  });
  app.patch(`${base}/:id`,async request=>{
    const {workspaceId,id}=item.parse(request.params),user=await member(pool,request,workspaceId,"creator");
    const body=z.object({title:title.optional(),archived:z.boolean().optional()}).strict().parse(request.body),thread=await find(workspaceId,id);
    if(thread.created_by!==user.id&&user.role!=="admin")throw new HttpError(403,"Only the person who started this chat or a workspace admin can change it.");
    return (await pool.query(`UPDATE threads SET title=COALESCE($3,title),archived_at=CASE WHEN $4::boolean IS NULL THEN archived_at WHEN $4 THEN COALESCE(archived_at,now()) ELSE NULL END,updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING ${columns}`,[workspaceId,id,body.title??null,body.archived??null])).rows[0];
  });
  app.get(`${base}/:id/runs`,async request=>{
    const {workspaceId,id}=item.parse(request.params);await member(pool,request,workspaceId);await find(workspaceId,id);
    return listRuns(pool,workspaceId,{threadId:id});
  });
}

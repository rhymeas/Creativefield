import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError,member} from "./auth";
import {transaction} from "./db";

/* Canvas mode boards: a board is a thread with kind='board' (server/threads.ts lists, creates, renames
   and archives it; runs are filed under it through linkThread) plus one JSON document stored here. */
const base="/api/v1/workspaces/:workspaceId/threads/:id/board";
const params=z.object({workspaceId:z.uuid(),id:z.uuid()});
export const BOARD_ITEM_KINDS=["image","video","model","block","note","text","section","swatch"] as const;
const finite=z.number().refine(Number.isFinite,"must be a finite number");
const positive=finite.refine(value=>value>0,"must be greater than zero");
const boardItem=z.looseObject({id:z.string().min(1).max(64),kind:z.enum(BOARD_ITEM_KINDS),x:finite,y:finite,w:positive,h:positive});
const boardEdge=z.looseObject({id:z.string().min(1).max(64),from:z.string().min(1).max(64),to:z.string().min(1).max(64)});
/* Where a result lands when the person moved or resized its placeholder, by run id. */
const boardSpots=z.record(z.string().max(128),z.object({x:finite,y:finite,w:positive.optional()}));
export const boardDocument=z.object({version:z.literal(1),items:z.array(boardItem).max(2000),edges:z.array(boardEdge).max(4000),view:z.object({x:finite,y:finite,zoom:positive}).optional(),spots:boardSpots.optional()});
export type BoardDocument=z.infer<typeof boardDocument>;

/** Every `assetId` string anywhere inside the items (an image tile, a swatch picked from a picture, ...). */
function assetIds(value:unknown,found:Set<string>,depth=0):Set<string>{
  if(depth>16||value===null||typeof value!=="object")return found;
  if(Array.isArray(value)){for(const entry of value)assetIds(entry,found,depth+1);return found;}
  for(const [key,entry] of Object.entries(value)){
    if(key==="assetId"&&typeof entry==="string")found.add(entry);else assetIds(entry,found,depth+1);
  }
  return found;
}

/** Throws 422 when the document is malformed, has duplicate item ids or an edge to an item it does not hold. */
export function validateBoard(document:unknown):{document:BoardDocument;assets:string[]}{
  const parsed=boardDocument.safeParse(document);
  if(!parsed.success)throw new HttpError(422,`The board is invalid: ${parsed.error.issues[0]?.path.join(".")||"document"} ${parsed.error.issues[0]?.message??""}`.trim());
  const ids=new Set<string>();
  for(const item of parsed.data.items){if(ids.has(item.id))throw new HttpError(422,`The board is invalid: item ${item.id} appears twice.`);ids.add(item.id);}
  for(const edge of parsed.data.edges)if(!ids.has(edge.from)||!ids.has(edge.to))throw new HttpError(422,`The board is invalid: link ${edge.id} points to an item that is not on the board.`);
  const assets=[...assetIds(parsed.data.items,new Set())];
  if(assets.some(id=>!z.uuid().safeParse(id).success))throw new HttpError(422,"The board is invalid: an assetId is not an asset id.");
  return {document:parsed.data,assets};
}

/** Where a picture or clip sits, for "Open in Canvas" / "Open in chat" in the full view: the boards that hold it (with
 *  the board item, so the board opens on it), newest first, then the chat or board whose run made it. Archived boards
 *  and chats are left out. A piece placed nowhere has no places. */
export type AssetPlace={kind:"board"|"chat";id:string;title:string;project_id:string;item_id?:string};
export async function assetPlaces(pool:Pool,workspaceId:string,assetId:string):Promise<AssetPlace[]>{
  const boards=(await pool.query(`SELECT 'board' AS kind,t.id,t.title,t.project_id,(SELECT i->>'id' FROM jsonb_array_elements(t.board->'items') i WHERE i->>'assetId'=$2 LIMIT 1) AS item_id
    FROM threads t WHERE t.workspace_id=$1 AND t.kind='board' AND t.archived_at IS NULL AND jsonb_typeof(t.board->'items')='array'
    AND t.board->'items' @> jsonb_build_array(jsonb_build_object('assetId',$2::text)) ORDER BY t.updated_at DESC,t.id LIMIT 5`,[workspaceId,assetId])).rows as AssetPlace[];
  const made=(await pool.query(`SELECT t.kind,t.id,t.title,t.project_id FROM runs r JOIN threads t ON t.workspace_id=r.workspace_id AND t.id=r.thread_id
    WHERE r.workspace_id=$1 AND r.deleted_at IS NULL AND r.output_ids @> jsonb_build_array($2::text) AND t.archived_at IS NULL ORDER BY r.created_at DESC LIMIT 1`,[workspaceId,assetId])).rows[0] as AssetPlace|undefined;
  return made&&!boards.some(board=>board.id===made.id)?[...boards,made]:boards;
}

export async function boardRoutes(app:FastifyInstance,pool:Pool){
  app.get(base,async request=>{
    const {workspaceId,id}=params.parse(request.params);await member(pool,request,workspaceId);
    /* ?since=<revision>: an open tab asking every few seconds whether another tab saved; unchanged costs no document. */
    const since=z.object({since:z.coerce.number().int().min(0).optional()}).parse(request.query??{}).since;
    if(since!==undefined){
      const head=(await pool.query("SELECT board_revision AS revision FROM threads WHERE workspace_id=$1 AND id=$2 AND kind='board'",[workspaceId,id])).rows[0];
      if(!head)throw new HttpError(404,"Board not found");
      if(head.revision===since)return {revision:head.revision,unchanged:true};
    }
    const row=(await pool.query("SELECT id,title,project_id,board_revision AS revision,board AS document FROM threads WHERE workspace_id=$1 AND id=$2 AND kind='board'",[workspaceId,id])).rows[0];
    if(!row)throw new HttpError(404,"Board not found");return row;
  });
  app.get("/api/v1/workspaces/:workspaceId/assets/:id/places",async request=>{
    const {workspaceId,id}=params.parse(request.params);await member(pool,request,workspaceId);
    if(!(await pool.query("SELECT 1 FROM assets WHERE workspace_id=$1 AND id=$2",[workspaceId,id])).rowCount)throw new HttpError(404,"Asset not found");
    return assetPlaces(pool,workspaceId,id);
  });
  app.put(base,{bodyLimit:2*1024*1024},async (request,reply)=>{
    const {workspaceId,id}=params.parse(request.params);await member(pool,request,workspaceId,"creator");
    const body=z.object({revision:z.number().int().min(0),document:z.unknown()}).strict().parse(request.body);
    const {document,assets}=validateBoard(body.document);
    const result=await transaction(pool,async client=>{
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`board/${id}`]);
      const board=(await client.query("SELECT project_id,archived_at,board_revision FROM threads WHERE workspace_id=$1 AND id=$2 AND kind='board' FOR UPDATE",[workspaceId,id])).rows[0];
      if(!board)throw new HttpError(404,"Board not found");
      if(board.archived_at)throw new HttpError(409,"This board is archived. Restore it before changing it.");
      if(board.board_revision!==body.revision)return {conflict:board.board_revision as number};
      if(assets.length){
        const found=(await client.query("SELECT id FROM assets WHERE workspace_id=$1 AND project_id=$2 AND id=ANY($3::uuid[]) FOR KEY SHARE",[workspaceId,board.project_id,assets])).rowCount;
        if(found!==assets.length)throw new HttpError(422,"Board pictures and videos must be assets of this board's project.");
      }
      const saved=(await client.query("UPDATE threads SET board=$3,board_revision=board_revision+1,updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING board_revision AS revision",[workspaceId,id,JSON.stringify(document)])).rows[0];
      return {revision:saved.revision as number};
    });
    if("conflict" in result)return reply.code(409).send({error:"This board has a newer saved revision. Reload it before saving again.",revision:result.conflict});
    return result;
  });
}

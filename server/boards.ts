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
export const boardDocument=z.object({version:z.literal(1),items:z.array(boardItem).max(2000),edges:z.array(boardEdge).max(4000),view:z.object({x:finite,y:finite,zoom:positive}).optional()});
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

export async function boardRoutes(app:FastifyInstance,pool:Pool){
  app.get(base,async request=>{
    const {workspaceId,id}=params.parse(request.params);await member(pool,request,workspaceId);
    const row=(await pool.query("SELECT id,title,project_id,board_revision AS revision,board AS document FROM threads WHERE workspace_id=$1 AND id=$2 AND kind='board'",[workspaceId,id])).rows[0];
    if(!row)throw new HttpError(404,"Board not found");return row;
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

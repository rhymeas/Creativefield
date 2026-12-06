import type {Pool} from "pg";
import {publicColumns} from "./run-submission";

/** A thread's runs also carry invocation limited to {controls,inputs} (the prompt and reference pictures of each turn).
 *  The lightweight run list (project feed and chat threads): public columns plus the first output's type and shape.
 *  A thread lists its newest 200 runs, oldest first, so a chat reads top to bottom. */
/** The video Finish a run asked for ("normal" is the draft): a finished draft offers Make 2K (src/team/make-2k.ts). */
const QUALITY="invocation->'controls'->>'quality' AS quality";
export async function listRuns(pool:Pool,workspaceId:string,scope:{projectId?:string;threadId?:string}){
  const rows=(await pool.query(scope.threadId
    ?`SELECT * FROM (SELECT ${publicColumns},${QUALITY},jsonb_build_object('controls',invocation->'controls','inputs',invocation->'inputs') AS invocation FROM runs WHERE workspace_id=$1 AND deleted_at IS NULL AND thread_id=$2 ORDER BY created_at DESC,id DESC LIMIT 200) newest ORDER BY created_at ASC,id ASC`
    :`SELECT ${publicColumns},${QUALITY} FROM runs WHERE workspace_id=$1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR project_id=$2) ORDER BY created_at DESC LIMIT 200`,
    [workspaceId,scope.threadId??scope.projectId??null])).rows;
  const ids=[...new Set(rows.flatMap(row=>Array.isArray(row.output_ids)?row.output_ids:[]).filter((id):id is string=>typeof id==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)))];
  /* The output's shape travels with the run, so a feed tile keeps its place before its picture arrives. */
  const assetRows:Array<{id:string;content_type:string;width:string|null;height:string|null}>=ids.length?(await pool.query("SELECT id,content_type,COALESCE(metadata->>'width',metadata->'imageValidation'->>'width') AS width,COALESCE(metadata->>'height',metadata->'imageValidation'->>'height') AS height FROM assets WHERE workspace_id=$1 AND id=ANY($2::uuid[]) AND metadata->>'libraryHidden' IS DISTINCT FROM 'true'",[workspaceId,ids])).rows:[];
  const types=new Map(assetRows.map(asset=>[asset.id,asset.content_type]));
  const aspects=new Map(assetRows.flatMap(asset=>{const width=Number(asset.width),height=Number(asset.height);return width>0&&height>0?[[asset.id,Math.round(width/height*1000)/1000] as const]:[];}));
  return rows.map(row=>{const output_ids=(Array.isArray(row.output_ids)?row.output_ids:[]).filter((id:unknown)=>typeof id==="string"&&types.has(id.toLowerCase()));return {...row,output_ids,remote_id:row.worker_id?row.remote_id:null,output_content_type:types.get(output_ids[0]?.toLowerCase())??null,output_aspect:aspects.get(output_ids[0]?.toLowerCase())??null};});
}

import type {Pool} from "pg";
import {publicColumns} from "./run-submission";

/** A thread's runs also carry invocation limited to {controls,inputs} (the prompt and reference pictures of each turn).
 *  The lightweight run list (project feed and chat threads): public columns plus the first output's type and shape.
 *  A thread lists its newest 200 runs, oldest first, so a chat reads top to bottom. */
/** The video Finish a run asked for ("normal" is the draft): a finished draft offers Make 2K (src/team/make-2k.ts). */
const QUALITY="invocation->'controls'->>'quality' AS quality";
/** What a run repeats after "Try again" (server/retry-run.ts): `retryOf` the run pressed on, `retryOfAll` that one and
 *  every one before it, newest first. A board or chat still holding any of these ids, hidden by now, takes this run's. */
const REPEATS=`invocation->>'retryOf' AS "retryOf",invocation->'retryOfAll' AS "retryOfAll"`;
/** How long after a run's last update a pending background face-refine still asks clients to poll. */
export const REFINE_POLL_WINDOW_MS=5*60_000;
export type ListedAsset={id:string;content_type:string;width:string|null;height:string|null;replaced_from?:string|null;refine_reason?:string|null;library_hidden?:boolean|null;sheet_pending?:boolean|null;gen_capability?:string|null};
export type ResolvedRunOutputs={output_ids:string[];replaced_outputs?:Record<string,string>;refining?:boolean};

/** Drops hidden intermediates and superseded originals (refinedFrom / stitchedFrom / sheetFrom) from a run's
 *  listed output_ids while reporting which winning asset replaced them, and flags fresh pending background
 *  face-refines or Stage 2 character-sheet rebuilds so Canvas keeps polling and shows one final card. */
export function resolveRunOutputs(
  rawOutputIds:unknown,
  assetsById:ReadonlyMap<string,ListedAsset>,
  state:string,
  updatedAt:unknown,
  now=Date.now(),
):ResolvedRunOutputs{
  const present=(Array.isArray(rawOutputIds)?rawOutputIds:[]).filter((id):id is string=>typeof id==="string"&&assetsById.has(id.toLowerCase()));
  const visible=present.filter(id=>assetsById.get(id.toLowerCase())?.library_hidden!==true);
  const byLower=new Map<string,string>();
  for(const id of visible){const key=id.toLowerCase();if(!byLower.has(key))byLower.set(key,id);}
  const directReplacement=new Map<string,string>();
  for(const id of visible){
    const asset=assetsById.get(id.toLowerCase());
    const fromLower=typeof asset?.replaced_from==="string"?asset.replaced_from.toLowerCase():"";
    if(!fromLower||fromLower===id.toLowerCase()||!byLower.has(fromLower))continue;
    if(!directReplacement.has(fromLower))directReplacement.set(fromLower,id);
  }
  const replaced_outputs:Record<string,string>={};
  for(const oldId of visible){
    const start=oldId.toLowerCase();
    if(!directReplacement.has(start))continue;
    let current=directReplacement.get(start)!;
    const visited=new Set<string>([start,current.toLowerCase()]);
    while(true){
      const next=directReplacement.get(current.toLowerCase());
      if(!next||visited.has(next.toLowerCase()))break;
      visited.add(next.toLowerCase());
      current=next;
    }
    if(current.toLowerCase()!==start)replaced_outputs[oldId]=current;
  }
  const output_ids=visible.filter(id=>!(id in replaced_outputs));
  const updatedMs=updatedAt instanceof Date?updatedAt.getTime():typeof updatedAt==="string"||typeof updatedAt==="number"?Date.parse(String(updatedAt)):NaN;
  const fresh=Number.isFinite(updatedMs)&&now-updatedMs<=REFINE_POLL_WINDOW_MS;
  const pendingSheet=output_ids.length===0&&present.some(id=>assetsById.get(id.toLowerCase())?.sheet_pending===true);
  const refining=state==="succeeded"&&fresh&&(pendingSheet||output_ids.some(id=>assetsById.get(id.toLowerCase())?.refine_reason==="after_publish"));
  return {
    output_ids,
    ...(Object.keys(replaced_outputs).length?{replaced_outputs}:{}),
    ...(refining?{refining:true}:{}),
  };
}

export async function listRuns(pool:Pool,workspaceId:string,scope:{projectId?:string;threadId?:string}){
  const rows=(await pool.query(scope.threadId
    ?`SELECT * FROM (SELECT ${publicColumns},${QUALITY},${REPEATS},jsonb_build_object('controls',invocation->'controls','inputs',invocation->'inputs') AS invocation FROM runs WHERE workspace_id=$1 AND deleted_at IS NULL AND thread_id=$2 ORDER BY created_at DESC,id DESC LIMIT 200) newest ORDER BY created_at ASC,id ASC`
    :`SELECT ${publicColumns},${QUALITY},${REPEATS} FROM runs WHERE workspace_id=$1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR project_id=$2) ORDER BY created_at DESC LIMIT 200`,
    [workspaceId,scope.threadId??scope.projectId??null])).rows;
  const ids=[...new Set(rows.flatMap(row=>Array.isArray(row.output_ids)?row.output_ids:[]).filter((id):id is string=>typeof id==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)))];
  /* The output's shape travels with the run, so a feed tile keeps its place before its picture arrives. */
  const assetRows:ListedAsset[]=ids.length?(await pool.query("SELECT id,content_type,COALESCE(metadata->>'width',metadata->'imageValidation'->>'width') AS width,COALESCE(metadata->>'height',metadata->'imageValidation'->>'height') AS height,COALESCE(metadata->>'refinedFrom',metadata->>'stitchedFrom',metadata->>'sheetFrom') AS replaced_from,metadata->'faceEyeRefine'->>'reason' AS refine_reason,(metadata->>'libraryHidden'='true') AS library_hidden,(metadata->>'sheetRebuildPending'='true') AS sheet_pending,metadata->'generation'->>'capabilityId' AS gen_capability FROM assets WHERE workspace_id=$1 AND id=ANY($2::uuid[])",[workspaceId,ids])).rows:[];
  const assetsById=new Map(assetRows.map(asset=>[asset.id.toLowerCase(),asset]));
  const types=new Map(assetRows.map(asset=>[asset.id.toLowerCase(),asset.content_type]));
  const aspects=new Map(assetRows.flatMap(asset=>{const width=Number(asset.width),height=Number(asset.height);return width>0&&height>0?[[asset.id.toLowerCase(),Math.round(width/height*1000)/1000] as const]:[];}));
  const now=Date.now();
  return rows.map(row=>{
    const resolved=resolveRunOutputs(row.output_ids,assetsById,String(row.state??""),row.updated_at,now);
    const first=resolved.output_ids[0]?.toLowerCase();
    const outputCap=first?assetsById.get(first)?.gen_capability??null:null;
    const output_capability_id=outputCap&&outputCap!==row.capability_id?outputCap:undefined;
    return {...row,...resolved,...(output_capability_id?{output_capability_id}:{}),remote_id:row.worker_id?row.remote_id:null,output_content_type:first?types.get(first)??null:null,output_aspect:first?aspects.get(first)??null:null};
  });
}

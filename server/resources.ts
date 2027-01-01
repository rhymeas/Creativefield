import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { graphSavesStyle, styleKeyBelongs } from "../src/capabilities/style-lora";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { member, HttpError } from "./auth";
import { transaction } from "./db";
import { newId, hashToken } from "./crypto";
import type { DiskStore } from "./storage";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {createReadStream} from "node:fs";
import {mkdir,readFile,rename,stat} from "node:fs/promises";
import nodePath from "node:path";
import {createHash} from "node:crypto";
import {byteRange} from "./range";
import {generationSchema} from "./storyboard-execution";
import {DEFAULT_PNG_VALIDATION_LIMITS,PngValidationError,validatePngBytes} from "./image-artifacts-validation";
import {sanitizedImageProvenance,sanitizedRelationMetadata} from "./image-artifacts";
import {elementInputsSchema} from "./element-inputs";
import {deleteLibraryAsset} from "./asset-deletion";
import {inspectGlb} from "../src/team/three-d/glb-document";
import {deleteRun} from "./runs";
import {markUsed,noteWritten,startThumbSweeps,thumbsRoot} from "./thumb-cache";
import {guestsOnly} from "./cloud-keys";
import {measuredMediaFacts,probeVideo} from "./media";

const base = "/api/v1/workspaces/:workspaceId";
const ws = z.object({ workspaceId: z.uuid() });
const item = ws.extend({ id: z.uuid() });
const name = z.string().trim().min(1).max(120);
const text = z.string().max(20000);
const assetColumns = "id,project_id,name,media_type,content_type,sha256,bytes,parent_id,created_at,metadata";
const ACTIVE_RUN = ["pending","submitting","submission_unknown","queued","running","cancel_requested"];

type GenerationRow={asset_id:string;run_id:string;capability_id:string;capability_version:string;route_id:string|null;worker_id:string|null;created_at:Date;updated_at:Date;upscale_chain:{parentRunId?:string;sourceAssetId?:string;rootRunId?:string;scale?:number}|null};
/**
 * How a stored file was made, for the library cards: the producing run, how long it took, and for the
 * chained HD finish the parent run and the source file. Videos did not carry this in their metadata
 * before, so the producer is read from the runs that list the file as an output (old files included).
 */
type CachedCopy={path:string;size:number};
const executeFile=promisify(execFile);
const smallCopies=new Map<string,Promise<CachedCopy>>();
let smallCopyJobs=0,sharpLoader:Promise<(typeof import("sharp"))["default"]>|undefined;
const smallCopyWaiting:Array<()=>void>=[];
const getSharp=()=>(sharpLoader??=import("sharp").then(m=>m.default));
/** At most four pictures are decoded at once, so bursts stay fast without exhausting memory. */
async function smallCopySlot<T>(work:()=>Promise<T>):Promise<T>{
  if(smallCopyJobs>=4)await new Promise<void>(resolve=>smallCopyWaiting.push(resolve));
  smallCopyJobs++;
  try{return await work();}finally{smallCopyJobs--;smallCopyWaiting.shift()?.();}
}
/** The widths a picture is served at besides its original (the board's picture pyramid,). */
export const COPY_WIDTHS=["64","160","320","640","1280","2560"] as const;
const copyKey=(storageKey:string,info:{size:number;mtimeMs:number})=>createHash("sha256").update(`${storageKey}|${info.size}|${info.mtimeMs}`).digest("hex").slice(0,32);
/** A WebP copy of a picture at most `width` wide, written once. Copies under 640 are made from the 640 copy, so a
    zoomed-out board of thousands of pictures decodes each original once, not once per size. */
function cachedWebp(target:string,dir:string,make:(sharp:(typeof import("sharp"))["default"],part:string)=>Promise<number>):Promise<CachedCopy>{
  let pending=smallCopies.get(target);
  if(!pending){
    pending=(async()=>{
      const hit=await stat(target).catch(()=>null);
      if(hit)return {path:target,size:hit.size};
      return smallCopySlot(async()=>{
        const again=await stat(target).catch(()=>null);
        if(again)return {path:target,size:again.size};
        await mkdir(dir,{recursive:true});
        const sharp=await getSharp(),part=`${target}.${process.pid}.part`;
        const size=await make(sharp,part);
        await rename(part,target);
        noteWritten(size);
        return {path:target,size};
      });
    })();
    smallCopies.set(target,pending);
    void pending.catch(()=>{}).finally(()=>smallCopies.delete(target));
  }
  return pending;
}
function smallCopy(file:string,workspaceId:string,storageKey:string,width:number,prefix="",baseSource?:()=>Promise<string>):Promise<CachedCopy>{
  return (async()=>{
    const info=await stat(file),name=copyKey(storageKey,info),dir=nodePath.join(thumbsRoot(),workspaceId);
    const target=nodePath.join(dir,`${prefix}${name}-${width}.webp`);
    const hit=await stat(target).catch(()=>null);
    if(hit)return {path:target,size:hit.size};
    const source=width<640?(baseSource?await baseSource():(await smallCopy(file,workspaceId,storageKey,640,prefix)).path):file;
    return cachedWebp(target,dir,async(sharp,part)=>{
      const options={limitInputPixels:120_000_000,failOn:"error" as const,sequentialRead:true};
      const image=sharp(source,options);
      const format=(await image.metadata()).format;
      if(format!=="png"&&format!=="jpeg"&&format!=="webp")throw new Error("not a supported picture");
      return (await image.rotate().resize({width,withoutEnlargement:true}).webp({quality:width>=1280?90:80}).toFile(part)).size;
    });
  })();
}
/** Cached single-frame WebP poster for a video asset so canvases never decode video streams just for thumbnails.
 *  `seconds` takes the frame at that time (a canvas block's input from a clip stopped part-way, user 2026-12-07). */
function videoPoster(file:string,workspaceId:string,storageKey:string,width:number,seconds?:number):Promise<CachedCopy>{
  return (async()=>{
    const info=await stat(file),name=copyKey(storageKey,info),dir=nodePath.join(thumbsRoot(),workspaceId);
    const tenths=seconds?Math.round(seconds*10):0,prefix=tenths?`v${tenths}-`:"v-";
    const make640=()=>cachedWebp(nodePath.join(dir,`${prefix}${name}-640.webp`),dir,async(sharp,part)=>{
      const extract=async(at:string)=>(await executeFile(process.env.FFMPEG_PATH??"ffmpeg",["-hide_banner","-loglevel","error","-nostdin","-ss",at,"-i",file,"-frames:v","1","-f","image2pipe","-vcodec","png","pipe:1"],{encoding:"buffer",timeout:15000,maxBuffer:16*1024*1024,windowsHide:true})).stdout as Buffer;
      let frame=await extract(tenths?(tenths/10).toFixed(1):"0.1").catch(()=>Buffer.alloc(0));
      if(!frame.length)frame=await extract("0").catch(()=>Buffer.alloc(0));
      if(!frame.length)throw new Error("empty video poster");
      return (await sharp(frame,{limitInputPixels:120_000_000}).resize({width:640,withoutEnlargement:true}).webp({quality:80}).toFile(part)).size;
    });
    const capped=Math.min(640,width);
    if(capped===640)return make640();
    return smallCopy(file,workspaceId,storageKey,capped,prefix,async()=>(await make640()).path);
  })();
}
export async function attachGenerationFacts(pool:Pool,workspaceId:string,items:Array<{id:string;created_at?:Date;metadata?:Record<string,unknown>}>){
  if(!items.length)return;
  const ids=items.map(row=>row.id);
  const rows=(await pool.query<GenerationRow>(`SELECT elem AS asset_id,r.id AS run_id,r.capability_id,r.capability_version,r.route_id,r.worker_id,r.created_at,r.updated_at,COALESCE(r.invocation->'upscaleChain',r.invocation->'finishChain') AS upscale_chain
    FROM runs r CROSS JOIN LATERAL jsonb_array_elements_text(r.output_ids) elem
    WHERE r.workspace_id=$1 AND elem=ANY($2::text[]) ORDER BY r.created_at DESC`,[workspaceId,ids])).rows;
  const latest=new Map<string,GenerationRow>();
  for(const row of rows)if(!latest.has(row.asset_id))latest.set(row.asset_id,row);
  const parentIds=[...new Set([...latest.values()].flatMap(row=>row.upscale_chain?.parentRunId?[row.upscale_chain.parentRunId]:[]))];
  const sourceIds=[...new Set([...latest.values()].flatMap(row=>row.upscale_chain?.sourceAssetId?[row.upscale_chain.sourceAssetId]:[]))];
  /* Every step of a chain that ran before this file (Smooth, then Upscale), so the card can name them all,
     not only the last one. A chain's steps share its root run: the first step's own run, or the Create Video
     run that ordered them. */
  const roots=new Map<string,string>();
  for(const row of latest.values())if(row.upscale_chain?.sourceAssetId)roots.set(row.run_id,row.upscale_chain.rootRunId??row.run_id);
  type FileRow={id:string;created_at:Date;content_type:string|null;width:string|null;height:string|null;duration_seconds:string|null};
  const fileIds=[...new Set([...ids,...sourceIds])];
  /* The four lookups only depend on `ids` and `latest`, so run them together. */
  const [parentRows,stepRuns,fileRows,upscaled]=await Promise.all([
    parentIds.length
      ? pool.query<{id:string;capability_id:string;created_at:Date;updated_at:Date}>("SELECT id,capability_id,created_at,updated_at FROM runs WHERE workspace_id=$1 AND id=ANY($2::uuid[])",[workspaceId,parentIds]).then(res=>res.rows)
      : Promise.resolve([]),
    roots.size
      ? pool.query<{id:string;root:string;capability_id:string;created_at:Date}>(`SELECT id,COALESCE(invocation->'finishChain'->>'rootRunId',id::text) AS root,capability_id,created_at FROM runs
        WHERE workspace_id=$1 AND state='succeeded' AND (invocation ? 'finishChain' OR invocation ? 'upscaleChain') AND (id::text=ANY($2::text[]) OR invocation->'finishChain'->>'rootRunId'=ANY($2::text[])) ORDER BY created_at`,[workspaceId,[...new Set(roots.values())]]).then(res=>res.rows)
      : Promise.resolve([]),
    fileIds.length
      ? pool.query<FileRow>(`SELECT id,created_at,content_type,COALESCE(metadata->>'width',metadata->'imageValidation'->>'width') AS width,COALESCE(metadata->>'height',metadata->'imageValidation'->>'height') AS height,metadata->>'durationSeconds' AS duration_seconds FROM assets WHERE workspace_id=$1 AND id=ANY($2::uuid[])`,[workspaceId,fileIds]).then(res=>res.rows)
      : Promise.resolve([]),
    pool.query<{source_asset_id:string;upscaled_asset_id:string;scale:string;capability_id:string;created_at:Date;updated_at:Date}>(`SELECT COALESCE(r.invocation->'upscaleChain',r.invocation->'finishChain')->>'sourceAssetId' AS source_asset_id,r.output_ids->>0 AS upscaled_asset_id,r.capability_id,COALESCE(r.invocation->'upscaleChain',r.invocation->'finishChain')->>'scale' AS scale,r.created_at,r.updated_at
      FROM runs r WHERE r.workspace_id=$1 AND r.state='succeeded' AND COALESCE(r.invocation->'upscaleChain',r.invocation->'finishChain')->>'sourceAssetId'=ANY($2::text[]) ORDER BY r.created_at DESC`,[workspaceId,ids]).then(res=>res.rows),
  ]);
  const parents=new Map<string,{capability_id:string;created_at:Date;updated_at:Date}>();
  for(const parent of parentRows)parents.set(parent.id,parent);
  const stepsBefore=(runId:string,until:Date)=>{const root=roots.get(runId);return root?stepRuns.filter(step=>step.root===root&&step.created_at<=until).map(step=>step.capability_id):undefined;};
  const files=new Map<string,FileRow>();
  for(const file of fileRows)files.set(file.id,file);
  const seconds=(from:Date,to:Date|undefined)=>to?Math.max(0,Math.round((to.getTime()-from.getTime())/1000)):0;
  const fileMeta=(id:string|undefined)=>{const file=id?files.get(id):undefined;const width=Number(file?.width),height=Number(file?.height),duration=Number(file?.duration_seconds);return file?{sourceWidth:width>0?width:undefined,sourceHeight:height>0?height:undefined,sourceDurationSeconds:duration>0?duration:undefined,sourceContentType:file.content_type??undefined}:{};};
  for(const row of items){
    const generation=latest.get(row.id);
    if(!generation)continue;
    const previous=(row.metadata?.generation&&typeof row.metadata.generation==="object"?row.metadata.generation:{}) as Record<string,unknown>;
    const chain=generation.upscale_chain,parent=chain?.parentRunId?parents.get(chain.parentRunId):undefined,sourceFile=chain?.sourceAssetId?files.get(chain.sourceAssetId):undefined;
    const published=row.created_at??generation.updated_at;
    row.metadata={...row.metadata,generation:{...previous,runId:generation.run_id,capabilityId:generation.capability_id,capabilityVersion:generation.capability_version,routeId:generation.route_id,workerId:generation.worker_id,startedAt:generation.created_at.toISOString(),finishedAt:published.toISOString(),seconds:seconds(generation.created_at,published),...(chain?.sourceAssetId?{upscale:{parentRunId:chain.parentRunId,sourceAssetId:chain.sourceAssetId,capabilityId:generation.capability_id,...(chain.scale?{scale:Number(chain.scale)}:{}),steps:stepsBefore(generation.run_id,generation.created_at),seconds:seconds(generation.created_at,published),parentCapabilityId:parent?.capability_id,parentSeconds:parent?seconds(parent.created_at,sourceFile?.created_at??parent.updated_at):undefined,...fileMeta(chain.sourceAssetId)}}:{})}};
  }
  /* The other side of the link: the upscaled file that was made from this one, so the card can offer a comparison. */
  const bySource=new Map<string,(typeof upscaled)[number]>();
  for(const row of upscaled)if(!bySource.has(row.source_asset_id))bySource.set(row.source_asset_id,row);
  for(const row of items){
    const link=bySource.get(row.id),generation=(row.metadata?.generation??{}) as Record<string,unknown>;
    if(!link||!link.upscaled_asset_id)continue;
    row.metadata={...row.metadata,generation:{...generation,upscaled:{assetId:link.upscaled_asset_id,...(link.scale?{scale:Number(link.scale)}:{}),seconds:seconds(link.created_at,link.updated_at),capabilityId:link.capability_id}}};
  }
}

/* An element's pictures: 16, a style up to 30 (checked where elements are made). */
const refs = z.array(z.uuid()).max(30).refine(a => new Set(a).size === a.length, "Duplicate reference");
/* A worker saves results under its own names (`Flux2-Klein_00032_.png`, `image-1792885667649.webp`).
   Those are number soup in a download folder, so a saved file is named after its project, the
   workflow that made it and the minute it was made, unless the stored name already reads well. */
/* provider-image-1 is how a hosted provider result (Comfy Router) is stored: no extension, no meaning. */
const poorName = /^provider-[a-z]+-\d+$|[\\/]|_\d{3,}_|\d{6,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32}/i;
const extensions: Record<string,string> = {"image/png":"png","image/jpeg":"jpg","image/webp":"webp","image/gif":"gif","video/mp4":"mp4","video/webm":"webm","video/quicktime":"mov","audio/mpeg":"mp3","audio/wav":"wav","audio/x-wav":"wav","audio/ogg":"ogg","audio/mp4":"m4a","audio/flac":"flac","model/gltf-binary":"glb"};
const slug = (value:string) => value.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu,"-").replace(/^-+|-+$/g,"").slice(0,48);
const asciiSlug = (value:string) => slug(value.normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^\x20-\x7e]+/g," "));
const stamp = (when:Date) => { const iso=when.toISOString(); return `${iso.slice(0,10)}-${iso.slice(11,16).replace(":","")}`; };
export function downloadName(asset:{name:string;content_type?:string|null;created_at:Date},projectName?:string|null,madeBy?:string|null){
  if(asset.name&&!poorName.test(asset.name)){
    /* A readable name keeps its words but always ends in an extension, so the file opens. */
    const known=extensions[asset.content_type??""],own=/\.[a-z0-9]{2,5}$/i.test(asset.name)||!known?asset.name:`${asset.name}.${known}`;
    return {utf8:own,ascii:own.normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^\x20-\x7e]+/g,"-")};
  }
  const dot=asset.name?.lastIndexOf(".")??-1;
  const extension=(dot>0?asset.name.slice(dot+1).toLowerCase().replace(/[^a-z0-9]/g,""):"")||extensions[asset.content_type??""]||"";
  const when=stamp(asset.created_at);
  const maker=asciiSlug(madeBy??"")||"upload";
  return {utf8:`${slug(projectName??"")||"comfyfield"}-${maker}-${when}${extension?`.${extension}`:""}`,ascii:`${asciiSlug(projectName??"")||"comfyfield"}-${maker}-${when}${extension?`.${extension}`:""}`};
}
export function dispositionHeader(kind:"attachment"|"inline",name:{ascii:string;utf8:string}){
  const encoded=encodeURIComponent(name.utf8).replace(/['()*]/g,char=>`%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${name.ascii.replace(/["\\]/g,c=>`\\${c}`)}"; filename*=UTF-8''${encoded}`;
}
/** The most pictures and clips one quick-access box holds. */
const BOX_MAX = 200;

async function ownedAssets(client: PoolClient, workspaceId: string, ids: string[]) {
  if (!ids.length) return;
  const result = await client.query("SELECT id FROM assets WHERE workspace_id=$1 AND id=ANY($2::uuid[])", [workspaceId,ids]);
  if (result.rows.length !== new Set(ids).size) throw new HttpError(404, "Reference asset not found in this workspace");
}

/** The one way a project row is made from a name. */
export async function insertProject(db: Pick<PoolClient, "query">, project: {id: string; workspaceId: string; name: string; description: string; userId: string}) {
  return (await db.query("INSERT INTO projects(id,workspace_id,name,description,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id,name,description,created_at", [project.id,project.workspaceId,project.name,project.description,project.userId])).rows[0];
}

/** The library's own list, newest first: what the Library screen shows, and what a paired phone may look at. */
export async function listLibraryAssets(pool: Pool, workspaceId: string, query: {projectId?: string; kind?: string; includeDocumentBitmaps: boolean; cursor?: string; limit: number}) {
  let cursor:[string,string]|undefined;
  if(query.cursor)try {cursor=z.tuple([z.iso.datetime(),z.uuid()]).parse(JSON.parse(Buffer.from(query.cursor,"base64url").toString("utf8")));}catch{throw new HttpError(400,"Invalid asset cursor");}
  const rows=(await pool.query(`SELECT ${assetColumns},to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time FROM assets WHERE workspace_id=$1 AND metadata->>'libraryHidden' IS DISTINCT FROM 'true' AND ($2::uuid IS NULL OR project_id=$2) AND ($3::timestamptz IS NULL OR (created_at,id)<($3::timestamptz,$4::uuid)) AND ($6::text IS NULL OR media_type=$6) AND ($6='mask' OR NOT (media_type='mask' AND metadata ? 'sourceLinkedMask')) AND ($7::boolean OR metadata->>'editorDocumentBitmap' IS DISTINCT FROM 'true') AND NOT (metadata ? 'posePreviewFrame' OR metadata ? 'posePreview') AND NOT (metadata ? 'fpsPrepare' OR metadata ? 'videoPrepare' OR (metadata ? 'sourceLinkedMask' AND $6 IS DISTINCT FROM 'mask') OR metadata ? 'maskNormalization' OR metadata ? 'cleanSource' OR metadata ? 'replaceAnchorFrame' OR metadata ? 'videoProbeSource' OR metadata ? 'blockout' OR metadata ? 'intermediate') ORDER BY created_at DESC,id DESC LIMIT $5`, [workspaceId,query.projectId ?? null,cursor?.[0]??null,cursor?.[1]??null,query.limit+1,query.kind??null,query.includeDocumentBitmaps])).rows;
  const more=rows.length>query.limit,items=rows.slice(0,query.limit),last=items.at(-1);
  const nextCursor=more&&last?Buffer.from(JSON.stringify([last.cursor_time,last.id])).toString("base64url"):null;
  for(const row of items)delete row.cursor_time;
  await attachGenerationFacts(pool,workspaceId,items);
  return {items,nextCursor};
}

export const assetContentQuery = z.object({download:z.enum(["1"]).optional(),w:z.enum(COPY_WIDTHS).optional(),t:z.coerce.number().min(0).max(36000).optional()}).strict();

/** One asset's file, a small copy or a video poster. The caller has already decided who may see this workspace. */
export async function sendAssetContent(pool: Pool, store: DiskStore, workspaceId: string, id: string, query: z.infer<typeof assetContentQuery>, request: FastifyRequest, reply: FastifyReply) {
  /* Small copies (?w=) skip the name lookup (board loads ask for hundreds); the full file, inline or downloaded, is named
     after its project, workflow and minute. */
  const asset = query.download==="1"||!query.w
    ? (await pool.query(`SELECT a.storage_key,a.name,a.content_type,a.bytes,a.created_at,p.name AS project_name,
      (SELECT COALESCE(v.manifest->>'title',r.capability_id) FROM runs r LEFT JOIN workflow_revisions v ON v.workspace_id=r.workspace_id AND v.id=r.workflow_revision_id
        WHERE r.workspace_id=a.workspace_id AND r.output_ids @> jsonb_build_array(a.id::text) ORDER BY r.created_at DESC LIMIT 1) AS made_by
      FROM assets a LEFT JOIN projects p ON p.workspace_id=a.workspace_id AND p.id=a.project_id WHERE a.workspace_id=$1 AND a.id=$2`,[workspaceId,id])).rows[0]
    : (await pool.query("SELECT storage_key,name,content_type,bytes,created_at FROM assets WHERE workspace_id=$1 AND id=$2",[workspaceId,id])).rows[0];
  if (!asset) throw new HttpError(404,"Asset not found");
  /* A released file lives in the guest's browser only; its row stays until the workspace goes. */
  const file=await store.file(workspaceId,asset.storage_key).catch(()=>null);
  if(!file)throw new HttpError(404,"This file is kept in your browser.");
  /* Tiles ask for a small copy (?w=640; the board any of COPY_WIDTHS) or video poster frame. */
  if(query.w&&!query.download){
    if(/^image\/(png|jpeg|webp)$/.test(asset.content_type)){
      const small=await smallCopy(file,workspaceId,asset.storage_key,Number(query.w)).catch(()=>undefined);
      if(small){markUsed(small.path);return reply.header("Content-Type","image/webp").header("Cache-Control","private, max-age=31536000, immutable").header("Content-Length",small.size).send(createReadStream(small.path));}
    }else if(asset.content_type.startsWith("video/")){
      const poster=await videoPoster(file,workspaceId,asset.storage_key,Number(query.w),query.t).catch(()=>undefined);
      if(!poster)return reply.code(404).send();
      markUsed(poster.path);
      return reply.header("Content-Type","image/webp").header("Cache-Control","private, max-age=31536000, immutable").header("Content-Length",poster.size).send(createReadStream(poster.path));
    }
  }
  const size=(await stat(file)).size;
  const range=byteRange(request.headers.range,size);
  const download=query.download;
  reply.header("Content-Type",asset.content_type).header("Accept-Ranges","bytes").header("Content-Disposition",dispositionHeader(download?"attachment":"inline",downloadName(asset,asset.project_name,asset.made_by)));
  if(range==="invalid")return reply.code(416).header("Content-Range",`bytes */${size}`).send();
  if(range){reply.code(206).header("Content-Range",`bytes ${range.start}-${range.end}/${size}`).header("Content-Length",range.end-range.start+1);}
  else reply.header("Content-Length",size);
  /* The file never changes under its id, so the browser keeps the original too (a reload refetched 40+ MB). */
  if(!download)reply.header("Cache-Control","private, max-age=31536000, immutable");
  return reply.send(createReadStream(file,range??undefined));
}

export async function resourceRoutes(app: FastifyInstance, pool: Pool, store: DiskStore) {
  startThumbSweeps();
  app.get(`${base}/projects`, async request => {
    const { workspaceId } = ws.parse(request.params); await member(pool,request,workspaceId);
    return (await pool.query("SELECT id,name,description,created_at,updated_at FROM projects WHERE workspace_id=$1 ORDER BY updated_at DESC", [workspaceId])).rows;
  });
  app.post(`${base}/projects`, async request => {
    const { workspaceId } = ws.parse(request.params), user = await member(pool,request,workspaceId,"creator");
    const body = z.object({ name, description: text.default("") }).strict().parse(request.body);
    return insertProject(pool, {id: newId(), workspaceId, name: body.name, description: body.description, userId: user.id});
  });
  app.patch(`${base}/projects/:id`, async request => {
    const { workspaceId,id } = item.parse(request.params); await member(pool,request,workspaceId,"creator");
    const body = z.object({ name, description: text.default("") }).strict().parse(request.body);
    const result = await pool.query("UPDATE projects SET name=$1,description=$2,updated_at=now() WHERE workspace_id=$3 AND id=$4 RETURNING id,name,description", [body.name,body.description,workspaceId,id]);
    if (!result.rowCount) throw new HttpError(404,"Project not found"); return result.rows[0];
  });
  app.delete(`${base}/projects/:id`, async request => {
    const { workspaceId,id } = item.parse(request.params); await member(pool,request,workspaceId,"creator");
    const count = await pool.query("SELECT (SELECT count(*) FROM assets WHERE workspace_id=$1 AND project_id=$2)+(SELECT count(*) FROM runs WHERE workspace_id=$1 AND project_id=$2)+(SELECT count(*) FROM storyboards WHERE workspace_id=$1 AND project_id=$2)+(SELECT count(*) FROM character_records WHERE workspace_id=$1 AND project_id=$2)+(SELECT count(*) FROM marketing_products WHERE workspace_id=$1 AND project_id=$2)+(SELECT count(*) FROM editor_documents WHERE workspace_id=$1 AND project_id=$2)+(SELECT count(*) FROM asset_deletions WHERE workspace_id=$1 AND project_id=$2 AND completed_at IS NULL) AS n", [workspaceId,id]);
    if (Number(count.rows[0].n)) throw new HttpError(409,"Project contains assets, unfinished file cleanup, storyboards, runs, characters or marketing records; preserve or move these records first");
    await transaction(pool, async client => {
      await client.query("DELETE FROM legacy_project_members WHERE workspace_id=$1 AND project_id=$2",[workspaceId,id]);
      await client.query("DELETE FROM projects WHERE workspace_id=$1 AND id=$2",[workspaceId,id]);
    }); return { removed: true };
  });

  app.get(`${base}/assets`, async request => {
    const { workspaceId } = ws.parse(request.params); const user=await member(pool,request,workspaceId);
    const query = z.object({ projectId: z.uuid().optional(),kind:z.enum(["image","video","audio","mask","layer","reference","model3d"]).optional(),includeDocumentBitmaps:z.enum(["true","false"]).default("false").transform(v=>v==="true"), cursor:z.string().max(512).optional(), limit: z.coerce.number().int().min(1).max(200).default(100) }).strict().parse(request.query);
    const {items,nextCursor}=await listLibraryAssets(pool,workspaceId,query);
    const pendingDeletion=user.role!=="viewer"?(await pool.query("SELECT asset_id AS id,name FROM asset_deletions WHERE workspace_id=$1 AND ($2::uuid IS NULL OR project_id=$2) AND completed_at IS NULL ORDER BY created_at,asset_id LIMIT 1",[workspaceId,query.projectId??null])).rows[0]:undefined;
    return {items,nextCursor,...(pendingDeletion?{pendingDeletion}:{})};
  });
  app.post(`${base}/assets/lookup`,async request=>{
    const {workspaceId}=ws.parse(request.params);await member(pool,request,workspaceId);
    const body=z.object({projectId:z.uuid(),ids:z.array(z.uuid()).max(200)}).strict().parse(request.body);
    if(!body.ids.length)return {items:[]};
    const items=(await pool.query(`SELECT ${assetColumns} FROM assets WHERE workspace_id=$1 AND project_id=$2 AND id=ANY($3::uuid[]) AND metadata->>'libraryHidden' IS DISTINCT FROM 'true'`,[workspaceId,body.projectId,body.ids])).rows;
    await attachGenerationFacts(pool,workspaceId,items);
    return {items};
  });
  app.get(`${base}/assets/:id`,async request=>{
    const {workspaceId,id}=item.parse(request.params);await member(pool,request,workspaceId);
    const query=z.object({probeVideo:z.enum(["1"]).optional()}).parse(request.query);
    const asset=(await pool.query(`SELECT ${assetColumns} FROM assets WHERE workspace_id=$1 AND id=$2`,[workspaceId,id])).rows[0];
    if(!asset)throw new HttpError(404,"Asset not found");
    if(query.probeVideo&&asset.media_type==="video"&&!asset.metadata?.durationSeconds){
      const source=(await pool.query("SELECT storage_key FROM assets WHERE workspace_id=$1 AND id=$2",[workspaceId,id])).rows[0];
      if(source)try{const video=await probeVideo(await store.file(workspaceId,source.storage_key));asset.metadata={...asset.metadata,durationSeconds:video.durationSeconds};}catch{/* Keep older uploads usable when the file or probe is unavailable. */}
    }
    const relations=(await pool.query("SELECT related_asset_id AS asset_id,role,ordinal,metadata FROM asset_relations WHERE workspace_id=$1 AND asset_id=$2 ORDER BY role,ordinal",[workspaceId,id])).rows.map(relation=>({...relation,metadata:sanitizedRelationMetadata(relation.metadata)}));
    /* The run that made it, found by its output (the full view's details, 2026-12-05): no project run list to search. */
    const producer=(await pool.query("SELECT id FROM runs WHERE workspace_id=$1 AND output_ids ? $2 ORDER BY created_at DESC LIMIT 1",[workspaceId,id])).rows[0]?.id??null;
    return {...asset,relations,provenance:sanitizedImageProvenance(asset.metadata),producer_run_id:producer};
  });
  app.post(`${base}/assets`, async request => {
    const { workspaceId } = ws.parse(request.params), user = await member(pool,request,workspaceId,"creator");
    const query = z.object({ projectId: z.uuid().optional(), parentId: z.uuid().optional(), kind: z.enum(["image","video","audio","mask","layer","reference","model3d"]).optional(),purpose:z.enum(["editor-document","intermediate"]).optional(),restoreId:z.uuid().optional() }).strict().parse(request.query);
    /* A guest's file comes back from their browser under its own id, so the records that name it still hold. */
    if(query.restoreId&&!guestsOnly())throw new HttpError(400,"Restoring is for hosted guests.");
    if(query.restoreId&&(await pool.query("SELECT id FROM assets WHERE id=$1",[query.restoreId])).rowCount)throw new HttpError(409,"That file is already here.");
    if(query.purpose==="editor-document"&&query.kind!=="layer")throw new HttpError(400,"Editor document pixels must be uploaded as PNG layers.");
    if (query.projectId && !(await pool.query("SELECT id FROM projects WHERE workspace_id=$1 AND id=$2",[workspaceId,query.projectId])).rowCount) throw new HttpError(404,"Project not found");
    const file = await request.file();
    if (!file) throw new HttpError(400,"Choose a media file");
    const allowed: Record<string,string> = { "image/png":"image", "image/jpeg":"image", "image/webp":"image", "image/gif":"image", "video/mp4":"video", "video/webm":"video", "video/quicktime":"video", "audio/mpeg":"audio", "audio/wav":"audio", "audio/x-wav":"audio", "audio/ogg":"audio", "audio/mp4":"audio", "audio/flac":"audio", "model/gltf-binary":"model3d" };
    const inferred = allowed[file.mimetype];
    if (!inferred) { file.file.resume(); throw new HttpError(415,"Upload a supported raster image, video, audio or GLB model"); }
    const mediaType = query.kind ?? inferred;
    if (["mask","layer","reference"].includes(mediaType) ? inferred !== "image" : mediaType !== inferred) { file.file.resume(); throw new HttpError(400,"Media kind does not match file type"); }
    if (["mask","layer"].includes(mediaType)&&file.mimetype!=="image/png") { file.file.resume(); throw new HttpError(415,"Image masks and layers must be PNG files"); }
    const saved = await store.put(workspaceId, file.file);
    const id=query.restoreId??newId();let inserting=false;
    try {
      if (file.file.truncated) throw new HttpError(413,"Upload exceeds configured limit");
      /* A tool's working file (a crop sent to a model, a painted mask) is an intermediate: kept for the
         run that uses it, never listed in the library or the content area. */
      let metadata:Record<string,unknown>=query.purpose==="editor-document"?{editorDocumentBitmap:true}:query.purpose==="intermediate"?{intermediate:true}:{};
      // Duration lets workspaces warn before automatically trimming an upload.
      // Probing is best-effort: unavailable ffprobe must not prevent an upload.
      /* Size and frame rate too, so cloud models that check them (Kling) can read the upload. */
      if(mediaType==="video"||mediaType==="image"||mediaType==="reference")metadata={...metadata,...await measuredMediaFacts(await store.file(workspaceId,saved.key),file.mimetype)};
      if(mediaType==="model3d"){if(saved.bytes>64*1024*1024)throw new HttpError(413,"GLB models must be smaller than 64 MB.");try{inspectGlb(await readFile(await store.file(workspaceId,saved.key)));metadata={format:"glb",version:2,bytes:saved.bytes};}catch(error){throw new HttpError(422,(error as Error).message);}}
      if(file.mimetype==="image/png"&&["image","mask","layer"].includes(mediaType)){
        if(saved.bytes>DEFAULT_PNG_VALIDATION_LIMITS.maxBytes)throw new HttpError(413,"The PNG file exceeds the allowed byte size");
        try{
          const validated=await validatePngBytes(await readFile(await store.file(workspaceId,saved.key)));
          metadata={...metadata,imageValidation:{validationVersion:1,format:"png",width:validated.width,height:validated.height,hasAlpha:validated.hasAlpha,semantic:mediaType}};
        }catch(error){
          if(error instanceof PngValidationError)throw new HttpError(error.code==="input_too_large"?413:422,error.message);
          throw error;
        }
      }
      /* One file is one asset: the same bytes uploaded again into the same project (a reference picked
         again, a pasted or dropped image, an example used twice) return the asset that is already
         there instead of a copy that would fill the library and the content area with duplicates.
         Uploads that need their own record keep it: a child of a parent, editor document pixels,
         a guest restore. */
      if(!query.parentId&&!query.purpose&&!query.restoreId){
        const existing=(await pool.query(`SELECT ${assetColumns} FROM assets WHERE workspace_id=$1 AND project_id IS NOT DISTINCT FROM $2::uuid AND sha256=$3 AND media_type=$4 AND metadata->>'libraryHidden' IS DISTINCT FROM 'true' ORDER BY created_at ASC LIMIT 1`,[workspaceId,query.projectId??null,saved.sha256,mediaType])).rows[0];
        if(existing){await store.remove(workspaceId,saved.key).catch(()=>{});return existing;}
      }
      inserting=true;
      return await transaction(pool,async client=>{
        if(query.parentId){
          const parent=await client.query("SELECT id FROM assets WHERE workspace_id=$1 AND id=$2 AND project_id IS NOT DISTINCT FROM $3::uuid FOR SHARE",[workspaceId,query.parentId,query.projectId??null]);
          if(!parent.rowCount)throw new HttpError(404,"Parent asset not found in this project");
        }
        const row=(await client.query(`INSERT INTO assets(id,workspace_id,project_id,name,media_type,content_type,storage_key,sha256,bytes,created_by,parent_id,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${assetColumns}`, [id,workspaceId,query.projectId ?? null,file.filename.slice(0,240),mediaType,file.mimetype,saved.key,saved.sha256,saved.bytes,user.id,query.parentId ?? null,JSON.stringify(metadata)])).rows[0];
        if(query.parentId&&query.projectId&&["image","mask","layer"].includes(mediaType))await client.query("INSERT INTO asset_relations(workspace_id,project_id,asset_id,related_asset_id,role,ordinal) VALUES($1,$2,$3,$4,'parent',0)",[workspaceId,query.projectId,id,query.parentId]);
        return row;
      });
    } catch(error) {
      if(inserting){
        // COMMIT acknowledgement can be lost. A deterministic ID lets us
        // recover the committed row; an unavailable database is ambiguity, so
        // retain the bytes for later reconciliation instead of deleting them.
        const durable=await pool.query(`SELECT ${assetColumns},storage_key FROM assets WHERE workspace_id=$1 AND id=$2`,[workspaceId,id]).then(result=>result.rows[0]).catch(()=>undefined);
        if(durable?.storage_key===saved.key&&durable.sha256===saved.sha256){delete durable.storage_key;return durable;}
        if(durable===null)await store.remove(workspaceId,saved.key).catch(()=>{});
        else if(durable===undefined){
          const confirmedAbsent=await pool.query("SELECT id FROM assets WHERE workspace_id=$1 AND id=$2",[workspaceId,id]).then(result=>!result.rowCount).catch(()=>false);
          if(confirmedAbsent)await store.remove(workspaceId,saved.key).catch(()=>{});
        }
      }else await store.remove(workspaceId,saved.key).catch(()=>{});
      throw error;
    }
  });
  app.get(`${base}/assets/:id/content`, async (request,reply) => {
    const { workspaceId,id } = item.parse(request.params); await member(pool,request,workspaceId);
    return sendAssetContent(pool,store,workspaceId,id,assetContentQuery.parse(request.query),request,reply);
  });
  /* A hosted guest's browser holds a checked copy, so the server gives up the bytes. The row stays: runs
     and relations name it, and a render sends the same bytes back. Nothing is released while a run works. */
  app.post(`${base}/assets/:id/release`,async request=>{
    const {workspaceId,id}=item.parse(request.params);await member(pool,request,workspaceId,"creator");
    if(!guestsOnly())throw new HttpError(400,"Releasing is for hosted guests.");
    const {sha256}=z.object({sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict().parse(request.body);
    const asset=(await pool.query("SELECT storage_key,sha256 FROM assets WHERE workspace_id=$1 AND id=$2",[workspaceId,id])).rows[0];
    if(!asset)throw new HttpError(404,"Asset not found");
    if(asset.sha256!==sha256)throw new HttpError(409,"The copy in this browser does not match.");
    if((await pool.query("SELECT 1 FROM runs WHERE workspace_id=$1 AND state=ANY($2::text[]) LIMIT 1",[workspaceId,ACTIVE_RUN])).rowCount)throw new HttpError(409,"A run is still working.");
    await store.remove(workspaceId,asset.storage_key).catch(error=>{if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;});
    return {released:true};
  });
  app.post(`${base}/assets/:id/restore`,async request=>{
    const {workspaceId,id}=item.parse(request.params);await member(pool,request,workspaceId,"creator");
    if(!guestsOnly())throw new HttpError(400,"Restoring is for hosted guests.");
    const asset=(await pool.query(`SELECT ${assetColumns},storage_key FROM assets WHERE workspace_id=$1 AND id=$2`,[workspaceId,id])).rows[0];
    if(!asset)throw new HttpError(404,"Asset not found");
    const {storage_key:key,...row}=asset,file=await request.file();
    if(!file)throw new HttpError(400,"Choose a media file");
    if(await store.file(workspaceId,key).then(()=>true,()=>false)){file.file.resume();return row;}
    const saved=await store.put(workspaceId,file.file,key.split("/")[1]);
    if(file.file.truncated||saved.sha256!==asset.sha256){await store.remove(workspaceId,key).catch(()=>{});throw new HttpError(422,"That is not the same file.");}
    return row;
  });
  app.delete(`${base}/assets/:id`, async request => {
    const { workspaceId,id } = item.parse(request.params); const user=await member(pool,request,workspaceId,"creator");
    return deleteLibraryAsset(pool,store,workspaceId,id,user);
  });
  /* A finished or failed result can leave the results. Its record stays as history, its own outputs
     leave the library unless another run or a storyboard still uses them. */
  app.delete(`${base}/runs/:id`, async (request,reply) => {
    const { workspaceId,id } = item.parse(request.params); const user=await member(pool,request,workspaceId,"creator");
    await deleteRun(pool,store,workspaceId,id,user);
    return reply.code(204).send();
  });

  app.get(`${base}/elements`, async request => {
    const { workspaceId } = ws.parse(request.params); await member(pool,request,workspaceId);
    const {projectId}=z.object({projectId:z.uuid().optional()}).strict().parse(request.query);
    if(projectId&&!(await pool.query("SELECT id FROM projects WHERE workspace_id=$1 AND id=$2",[workspaceId,projectId])).rowCount)throw new HttpError(404,"Project not found");
    return (await pool.query(`SELECT e.id,e.name,e.kind,e.description,e.settings,e.created_at,
      COALESCE(array_agg(a.id ORDER BY ea.added_at,ea.asset_id) FILTER(WHERE a.id IS NOT NULL),'{}') AS asset_ids,
      COALESCE(jsonb_agg(jsonb_build_object('id',a.id,'project_id',a.project_id,'name',a.name,'media_type',a.media_type,'content_type',a.content_type,'sha256',a.sha256,'bytes',a.bytes,'parent_id',a.parent_id,'created_at',a.created_at,'metadata',a.metadata) ORDER BY ea.added_at,ea.asset_id) FILTER(WHERE a.id IS NOT NULL),'[]') AS assets
      FROM elements e LEFT JOIN element_assets ea ON ea.workspace_id=e.workspace_id AND ea.element_id=e.id
      LEFT JOIN assets a ON a.workspace_id=ea.workspace_id AND a.id=ea.asset_id AND ($2::uuid IS NULL OR a.project_id=$2 OR a.project_id IS NULL)
      WHERE e.workspace_id=$1 GROUP BY e.id ORDER BY e.created_at DESC`,[workspaceId,projectId??null])).rows;
  });
  app.post(`${base}/elements`, async request => {
    const { workspaceId } = ws.parse(request.params), user = await member(pool,request,workspaceId,"creator");
    /* A style learns from up to 30 pictures; a quick-access box holds up to BOX_MAX; other elements keep the usual 16. */
    const body = z.object({ name, kind:z.enum(["character","product","environment","voice","style","material","box"]),description:text.default(""),assetIds:refs.default([]) }).strict()
      .refine(value=>value.kind==="style"||value.kind==="box"||value.assetIds.length<=16,"Too many pictures").parse(request.body);
    return transaction(pool, async client => {
      await ownedAssets(client,workspaceId,body.assetIds); const id=newId();
      await client.query("INSERT INTO elements(id,workspace_id,name,kind,description,created_by) VALUES($1,$2,$3,$4,$5,$6)",[id,workspaceId,body.name,body.kind,body.description,user.id]);
      for(const assetId of body.assetIds) await client.query("INSERT INTO element_assets(workspace_id,element_id,asset_id) VALUES($1,$2,$3)",[workspaceId,id,assetId]);
      return { id,...body };
    });
  });
  /* A saved material's name, folder, place in the tray and extracted swatch (rule 81's material library, 2026-12-02). The swatch is a
     workspace picture made by a background Extract › Material run; `swatchRun` is that run while it is being made. */
  app.patch(`${base}/elements/:id`, async request => {
    const { workspaceId, id } = z.object({ workspaceId:z.uuid(), id:z.uuid() }).parse(request.params); await member(pool,request,workspaceId,"creator");
    const body = z.object({ name:name.optional(), folder:z.string().trim().max(80).nullable().optional(), swatch:z.uuid().nullable().optional(), swatchRun:z.uuid().nullable().optional(), order:z.number().int().min(0).max(100_000).nullable().optional() }).strict().parse(request.body);
    const element=(await pool.query("SELECT kind,created_by FROM elements WHERE workspace_id=$1 AND id=$2",[workspaceId,id])).rows[0];
    if(!element)throw new HttpError(404,"Element not found");
    if((body.folder!==undefined||body.swatch!==undefined||body.swatchRun!==undefined||body.order!==undefined)&&element.kind!=="material")throw new HttpError(400,"Only materials have folders, swatches and a place in the tray.");
    if(body.swatch&&!(await pool.query("SELECT 1 FROM assets WHERE workspace_id=$1 AND id=$2 AND media_type='image'",[workspaceId,body.swatch])).rowCount)throw new HttpError(400,"The swatch must be a picture of this workspace.");
    if(body.swatchRun&&!(await pool.query("SELECT 1 FROM runs WHERE workspace_id=$1 AND id=$2",[workspaceId,body.swatchRun])).rowCount)throw new HttpError(400,"Unknown swatch run.");
    const settings:Record<string,unknown>={};
    for(const key of ["folder","swatch","swatchRun"] as const)if(body[key]!==undefined)settings[key]=body[key]||null;
    /* Its place in the tray (0 first; dragged into place, 2026-12-02). */
    if(body.order!==undefined)settings.order=body.order;
    return (await pool.query("UPDATE elements SET name=COALESCE($3,name),settings=settings||$4::jsonb WHERE workspace_id=$1 AND id=$2 RETURNING id,name,kind,settings",[workspaceId,id,body.name??null,JSON.stringify(settings)])).rows[0];
  });
  app.delete(`${base}/elements/:id`, async (request, reply) => {
    const { workspaceId, id } = item.parse(request.params); await member(pool, request, workspaceId, "creator");
    const removed = await transaction(pool, async client => {
      const row = (await client.query("SELECT kind FROM elements WHERE workspace_id=$1 AND id=$2", [workspaceId, id])).rows[0];
      if (!row) return 0;
      if (row.kind !== "material" && row.kind !== "box") throw new HttpError(400, "Only saved materials and boxes can be removed here.");
      await client.query("DELETE FROM element_assets WHERE workspace_id=$1 AND element_id=$2", [workspaceId, id]);
      return (await client.query("DELETE FROM elements WHERE workspace_id=$1 AND id=$2", [workspaceId, id])).rowCount ?? 0;
    });
    if (!removed) throw new HttpError(404, "Element not found");
    return reply.code(204).send();
  });
  /* A quick-access box (user 2026-12-09): put a picture or clip of the workspace in it, or take one out. The asset stays
     where it is (a library picture, server/library-assets.ts); the box only points at it. */
  const boxItem=z.object({ workspaceId:z.uuid(), id:z.uuid(), assetId:z.uuid() }).strict();
  const box=async(workspaceId:string,id:string)=>{
    const row=(await pool.query("SELECT kind FROM elements WHERE workspace_id=$1 AND id=$2",[workspaceId,id])).rows[0];
    if(!row)throw new HttpError(404,"Box not found");
    if(row.kind!=="box")throw new HttpError(400,"Only boxes take pictures one by one.");
  };
  app.post(`${base}/elements/:id/assets`, async request => {
    const { workspaceId,id } = item.parse(request.params); await member(pool,request,workspaceId,"creator");
    const { assetId } = z.object({ assetId:z.uuid() }).strict().parse(request.body);
    await box(workspaceId,id);
    const asset=(await pool.query("SELECT id,name,media_type FROM assets WHERE workspace_id=$1 AND id=$2",[workspaceId,assetId])).rows[0];
    if(!asset)throw new HttpError(404,"Reference asset not found in this workspace");
    const count=Number((await pool.query("SELECT count(*)::int AS n FROM element_assets WHERE workspace_id=$1 AND element_id=$2",[workspaceId,id])).rows[0].n);
    if(count>=BOX_MAX)throw new HttpError(400,`A box holds up to ${BOX_MAX} pictures and clips; make another box for more.`);
    await pool.query("INSERT INTO element_assets(workspace_id,element_id,asset_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[workspaceId,id,assetId]);
    return asset;
  });
  app.delete(`${base}/elements/:id/assets/:assetId`, async (request, reply) => {
    const { workspaceId,id,assetId } = boxItem.parse(request.params); await member(pool,request,workspaceId,"creator");
    await box(workspaceId,id);
    await pool.query("DELETE FROM element_assets WHERE workspace_id=$1 AND element_id=$2 AND asset_id=$3",[workspaceId,id,assetId]);
    return reply.code(204).send();
  });
  /* A saved style that trained its LoRA once: the run that trained it must have succeeded, used the style
     key, and belong to this workspace, so a later use loads that LoRA instead of training again. */
  app.put(`${base}/elements/:id/style-lora`, async request => {
    const { workspaceId,id } = item.parse(request.params); await member(pool,request,workspaceId,"creator");
    const body=z.object({ runId:z.uuid() }).strict().parse(request.body);
    const run=(await pool.query("SELECT state,worker_id,invocation,graph FROM runs WHERE workspace_id=$1 AND id=$2",[workspaceId,body.runId])).rows[0];
    /* Bound to this style: the key was made for it, and the run's own graph saved a LoRA under exactly that key. */
    const key=run?.invocation?.controls?.style_key;
    if(!run||run.state!=="succeeded"||!styleKeyBelongs(id,key)||!graphSavesStyle(run.graph,key))throw new HttpError(409,"That run did not train this style");
    const updated=await pool.query("UPDATE elements SET settings=settings||jsonb_build_object('styleLora',jsonb_build_object('key',$3::text,'workerId',$4::text)) WHERE workspace_id=$1 AND id=$2 AND kind='style' RETURNING settings",[workspaceId,id,key,run.worker_id]);
    if(!updated.rowCount)throw new HttpError(404,"Style not found");
    return updated.rows[0].settings;
  });
  const shot = z.object({ planKey:z.uuid().optional(), prompt:text, durationSeconds:z.number().positive().max(120), settings:z.object({ title:z.string().max(500).optional(), generation:generationSchema.optional(), capabilityId:z.string().max(120).optional(),cameraHint:z.string().max(500).optional(),audioPolicy:z.enum(["preserve","replace","mix","mute"]).default("mute"),elementInputs:elementInputsSchema.default({}) }).strict().default({audioPolicy:"mute",elementInputs:{}}), assets:z.array(z.object({role:z.enum(["start_image","end_image","motion_video","reference","mask","audio"]),assetId:z.uuid()}).strict()).max(16).default([]) }).strict();
  app.get(`${base}/storyboards`, async request => {
    const { workspaceId }=ws.parse(request.params); await member(pool,request,workspaceId);
    return (await pool.query("SELECT id,project_id,name,revision,created_at FROM storyboards WHERE workspace_id=$1 AND archived_at IS NULL ORDER BY created_at DESC",[workspaceId])).rows;
  });
  app.post(`${base}/storyboards`, async request => {
    const { workspaceId }=ws.parse(request.params), user=await member(pool,request,workspaceId,"creator");
    const body=z.object({ name,projectId:z.uuid() }).strict().parse(request.body);
    return (await pool.query("INSERT INTO storyboards(id,workspace_id,project_id,name,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id,name,project_id,revision",[newId(),workspaceId,body.projectId,body.name,user.id])).rows[0];
  });
  /* A board can be created and never removed, so abandoned ones pile up in the picker. Renders and
     stills are the record of what was produced, so removal archives the board instead of deleting it. */
  app.delete(`${base}/storyboards/:id`,async request=>{
    const { workspaceId,id }=item.parse(request.params); await member(pool,request,workspaceId,"creator");
    const updated=await pool.query("UPDATE storyboards SET archived_at=now() WHERE workspace_id=$1 AND id=$2 AND archived_at IS NULL RETURNING id",[workspaceId,id]);
    if(!updated.rowCount) throw new HttpError(404,"Storyboard not found");
    return { archived:id };
  });
  app.get(`${base}/storyboards/:id`,async request=>{
    const { workspaceId,id }=item.parse(request.params); await member(pool,request,workspaceId);
    const board=(await pool.query("SELECT id,name,project_id,revision FROM storyboards WHERE workspace_id=$1 AND id=$2",[workspaceId,id])).rows[0];
    if(!board) throw new HttpError(404,"Storyboard not found");
    const shots=(await pool.query("SELECT s.id,s.plan_key,s.ordinal,s.prompt,s.duration_seconds,s.settings,COALESCE(jsonb_agg(jsonb_build_object('role',a.role,'assetId',a.asset_id)) FILTER(WHERE a.asset_id IS NOT NULL),'[]') AS assets FROM shots s LEFT JOIN shot_assets a ON a.workspace_id=s.workspace_id AND a.shot_id=s.id WHERE s.workspace_id=$1 AND s.storyboard_id=$2 GROUP BY s.id ORDER BY s.ordinal",[workspaceId,id])).rows;
    return {...board,shots};
  });
  app.put(`${base}/storyboards/:id/shots`,async request=>{
    const { workspaceId,id }=item.parse(request.params); await member(pool,request,workspaceId,"creator");
    const body=z.object({ revision:z.number().int().positive(),shots:z.array(shot).max(100) }).strict().parse(request.body);
    return transaction(pool,async client=>{
      const board=(await client.query("SELECT revision,project_id FROM storyboards WHERE workspace_id=$1 AND id=$2 FOR UPDATE",[workspaceId,id])).rows[0];
      if(!board) throw new HttpError(404,"Storyboard not found");
      if(board.revision!==body.revision) throw new HttpError(409,"Storyboard changed; reload before saving");
      const previous=(await client.query("SELECT ordinal,plan_key FROM shots WHERE workspace_id=$1 AND storyboard_id=$2",[workspaceId,id])).rows;
      const planKeys=body.shots.map((s,i)=>s.planKey??previous.find(p=>p.ordinal===i)?.plan_key??newId());
      if(new Set(planKeys).size!==planKeys.length)throw new HttpError(400,"Duplicate shot plan identity");
      await ownedAssets(client,workspaceId,body.shots.flatMap(s=>s.assets.map(a=>a.assetId)));
      const elementPairs=[...new Map(body.shots.flatMap(s=>Object.values(s.settings.elementInputs)).map(binding=>[`${binding.elementId}:${binding.assetId}`,binding])).values()];
      if(elementPairs.length){
        const found=(await client.query(`SELECT e.id AS element_id,a.id AS asset_id FROM elements e JOIN element_assets ea ON ea.workspace_id=e.workspace_id AND ea.element_id=e.id JOIN assets a ON a.workspace_id=ea.workspace_id AND a.id=ea.asset_id WHERE e.workspace_id=$1 AND (a.project_id=$2 OR a.project_id IS NULL) AND e.id=ANY($3::uuid[]) AND a.id=ANY($4::uuid[])`,[workspaceId,board.project_id,elementPairs.map(binding=>binding.elementId),elementPairs.map(binding=>binding.assetId)])).rows;
        const available=new Set(found.map(row=>`${row.element_id}:${row.asset_id}`));if(elementPairs.some(binding=>!available.has(`${binding.elementId}:${binding.assetId}`)))throw new HttpError(404,"Storyboard Element asset not found");
      }
      for(const s of body.shots){if(new Set(s.assets.map(a=>a.role)).size!==s.assets.length)throw new HttpError(400,"Duplicate shot input role");if(s.assets.some(a=>Object.hasOwn(s.settings.elementInputs,a.role)))throw new HttpError(400,"Shot input cannot use both direct media and an Element asset");}
      await client.query("DELETE FROM shot_assets WHERE workspace_id=$1 AND shot_id IN (SELECT id FROM shots WHERE workspace_id=$1 AND storyboard_id=$2)",[workspaceId,id]);
      await client.query("DELETE FROM shots WHERE workspace_id=$1 AND storyboard_id=$2",[workspaceId,id]);
      for(const [ordinal,s] of body.shots.entries()) {
        const shotId=newId();
        await client.query("INSERT INTO shots(id,workspace_id,storyboard_id,ordinal,prompt,duration_seconds,settings,plan_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[shotId,workspaceId,id,ordinal,s.prompt,s.durationSeconds,JSON.stringify(s.settings),planKeys[ordinal]]);
        for(const a of s.assets) await client.query("INSERT INTO shot_assets(workspace_id,shot_id,asset_id,role) VALUES($1,$2,$3,$4)",[workspaceId,shotId,a.assetId,a.role]);
      }
      await client.query("UPDATE storyboards SET revision=revision+1 WHERE workspace_id=$1 AND id=$2",[workspaceId,id]);
      return { revision:board.revision+1,shots:body.shots.length };
    });
  });
  app.post(`${base}/imports/browser-projects`,async request=>{
    const { workspaceId }=ws.parse(request.params),user=await member(pool,request,workspaceId,"creator");
    const body=z.object({sourceId:z.string().min(1).max(200),scope:z.string().max(300),projects:z.array(z.object({name,promptIds:z.array(z.string().min(1).max(200)).max(2000)}).strict()).max(100)}).strict().parse(request.body);
    const hash=hashToken(JSON.stringify(body));
    return transaction(pool,async client=>{
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${workspaceId}/${body.sourceId}`]);
      const previous=(await client.query("SELECT payload_hash,result FROM imports WHERE workspace_id=$1 AND source_id=$2",[workspaceId,body.sourceId])).rows[0];
      if(previous) { if(previous.payload_hash!==hash) throw new HttpError(409,"Import ID already used for different data"); return {...previous.result,repeated:true}; }
      const projectIds:string[]=[];
      for(const p of body.projects) {
        const id=newId(); projectIds.push(id);
        await client.query("INSERT INTO projects(id,workspace_id,name,created_by) VALUES($1,$2,$3,$4)",[id,workspaceId,p.name,user.id]);
        for(const promptId of new Set(p.promptIds)) await client.query("INSERT INTO legacy_project_members(workspace_id,project_id,prompt_id,source_scope) VALUES($1,$2,$3,$4)",[workspaceId,id,promptId,body.scope]);
      }
      const result={projectIds,mediaImported:false,sourcePreserved:true};
      await client.query("INSERT INTO imports(workspace_id,source_id,payload_hash,result) VALUES($1,$2,$3,$4)",[workspaceId,body.sourceId,hash,JSON.stringify(result)]);
      return result;
    });
  });
}

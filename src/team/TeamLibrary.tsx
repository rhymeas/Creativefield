import type {ReactNode} from "react";
import {Fragment,lazy,Suspense,useEffect,useRef,useState} from "react";
import {Boxes,Clapperboard,Download,Eye,Image as ImageIcon,Palette,Pencil} from "lucide-react";
import {chooseLibraryScope,useLibraryScope} from "./library-scope";
import {usePhone} from "../ds/gestures";
import {ASSET_TYPE_DRAG,DayRail,useToast,dayAnchor,FrameStrip,Block,LazyVideo,MosaicGrid,MosaicTile,OrbitLoader,ResultTile,mosaicAccent,Button,ClampText,ConfirmDialog,ContactSheet,Dialog,IconButton,MediaViewer,MediaViewerInfo,Notice,EmptyState,HistoryItem,LinkButton,MediaCard,Meta,ResultGrid,SectionHeader,SegmentedTabs,StatusText,Toolbar,UploadSlot,UploadTile,densityColumnsClass,useDensity,type ContactSheetItem} from "../ds";

import {assetThumbUrl,assetUrl,uploadAsset,workspacePath,type Asset,type AssetPage,type Call,type Catalogue,type Project,type Run,type User,type Worker,type Workspace} from "./api";
import type {LibraryScreen} from "./navigation";
import {RunFrameInspection} from "./RunFrameInspection";
import {RunReferenceInspection} from "./RunReferenceInspection";
import { RunDevelop } from "./RunDevelop";
import {isOutOfMemory} from "../capabilities/memory-rescue";
import {ProblemCard} from "../ds/problem-card";
import {plainProblem} from "./problems";
import {FailedRunTile,feedShowsFailure,retryRun,startPictureId,useOutputKinds,type RetryConsent} from "./run-failures";
import {FeedImage} from "./FeedImage";
import {useActionProblem,withKey} from "./action-problem";
import {runFacts} from "./run-facts";
import {runShape} from "./run-shape";
import {groupByDay} from "./day-groups";
import {KeepTextDialog} from "./KeepTextDialog";
const SpeechAudioPlayer=lazy(()=>import("./audio/SpeechAudioPlayer").then(module=>({default:module.SpeechAudioPlayer})));
import {activeRun,runLabel} from "./state";
import {ExampleTiles} from "./ExampleTiles";
import {MediaPreview} from "./MediaPreview";
import {newestMediaFirst} from "./media-order";
import {adjacentItem} from "../ds/MediaSequence";
import {FEATURED_VIDEO_EXAMPLES,LIBRARY_EXAMPLE_VIDEOS,SQUAREHEAD_EXAMPLE_IMAGES,SQUAREHEAD_EXAMPLE_VIDEOS,promoReelForCapability} from "./reels";
import {jobQueueTitle} from "./job-queue";
import {producerRunId,recreatableRunId,useRecreate,useRecreateById,useRescue} from "./recreate";
import {EXACT_COLOUR_CAPABILITY} from "../workflow/exact-colour";
import {capabilityHasControl,isTrackedMaskWorkflow} from "../capabilities/lookup";
import {sharpenRunBody} from "./sharpen-run";
import {canMake2k,make2kRunBody} from "./make-2k";
import {feedHiddenIds,isEndResultAsset,libraryFeedAssets,useStoryboardFeed,type FeedScope} from "./media-feed";
import {assetCardFacts,assetFormat,assetSize,feedModeLabel,finishWords,generationOf,runCardFacts,type FeedCard} from "./feed-facts";
import {upscaleFactsFor,visibleRunInputs} from "./media-generation";
import {FileDetails} from "./file-details";

/** A click handler for a file whose run is known; nothing for a file that was uploaded. */
const withRun=(runId:string|undefined,go:(runId:string)=>Promise<void>)=>runId?()=>void go(runId):undefined;

/** The quiet top-left tag for a plain library file when no workflow mode is known. */
function fileTag(asset:Asset){return asset.media_type==="video"?"Video":asset.media_type==="image"?"Image":asset.media_type==="audio"?"Audio":asset.media_type==="model3d"?"3D":"Media";}

/** Width / height of a stored file from its record (measured at upload), or null when unknown. */
function assetShape(asset:Asset):number|null{
  const meta=asset.metadata as {width?:unknown;height?:unknown;imageValidation?:{width?:unknown;height?:unknown}}|undefined;
  const width=Number(meta?.width??meta?.imageValidation?.width),height=Number(meta?.height??meta?.imageValidation?.height);
  return width>0&&height>0?width/height:null;
}
/** A poll that read the same list keeps the old one, so the feed is not drawn again every few seconds. */
function unchanged<T>(old:T,next:T):T{return JSON.stringify(old)===JSON.stringify(next)?old:next;}
/** A file's run could not be opened in its tool again. */
function useOpenAgain(call:Call,workspaceId:string,{fail,clear}:Pick<ReturnType<typeof useActionProblem>,"fail"|"clear">){
  const last=useRef("");
  const open=useRecreateById(call,workspaceId,raw=>fail("The result was not opened",raw,()=>void again(last.current)));
  async function again(runId:string){last.current=runId;clear();await open(runId);}
  return again;
}

/** Whether the 4 s run poll should continue: only while the tab is visible and at least one run is active. */
export function shouldPollRuns(runs:ReadonlyArray<{state:string}>,hidden:boolean):boolean{
  return !hidden&&runs.some(run=>activeRun(run.state));
}
export function downloadJson(value:unknown,name:string){const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));const link=document.createElement("a");link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
export type RunTitles=Record<string,string>;
/** A chat's runs and how its screen lays out their tiles; every tile is the Library's own (`runItem`). */
export type RunThread={id:string;arrange:(tiles:Array<{run:Run;tile:ReactNode}>)=>ReactNode};
const needsReconciliation=(run:Run)=>run.state==="submission_unknown"||(run.state==="cancel_requested"&&!run.remote_id);
export const canOpenRunInNodes=(run:Run,localWorkers:Record<string,true>)=>run.state==="succeeded"&&!!run.worker_id&&!!localWorkers[run.worker_id]&&!!run.remote_id;
const runTone=(state:string)=>/fail|cancel|error|unknown/.test(state)?"warn" as const:/succe|complete|done/.test(state)?"ok" as const:/run|start|submit/.test(state)?"active" as const:"idle" as const;
const ModelPreview=lazy(()=>import("../image/Studio3DViewer").then(m=>({default:m.Studio3DViewer})));
const ModelThumb=lazy(()=>import("../image/ModelThumb").then(m=>({default:m.ModelThumb})));
/** A 3D grid tile renders an instant cached WebP snapshot (zero idle WebGL contexts) and opens the studio viewer on click. */
function LazyModel({url,label,onOpen}:{url:string;label?:string;onOpen?:()=>void}){
  return <Suspense fallback={<OrbitLoader label="Loading 3D preview"/>}><ModelThumb url={url} alt={label} onOpen={onOpen}/></Suspense>;
}
export function TeamRuns({workspace,project,call,canEdit,authorized,version,user,titles={},capabilityId,hero,outputAction,examples,feed,linkedRunId,thread,workers,everyFailure}:{/** The Runs tab also lists failures older than a week. */everyFailure?:boolean;/** The app's worker list, when it has one: the runs do not read it again. */workers?:Worker[];/** A Simple mode chat (rule 80): its runs, oldest first, as the same tiles as everywhere, laid out by `arrange`. */thread?:RunThread;/** The shared feed of this kind (all video or all image results) instead of one workflow's runs. */feed?:FeedScope;linkedRunId?:string;/** Example media under the real runs, so a tool never looks empty. */examples?:"video"|"image";workspace:Workspace;project:Project;call:Call;canEdit:boolean;authorized:boolean;version:number;user:User;titles?:RunTitles;/** Beside a composer: show only this workflow's runs. */capabilityId?:string|string[];/** The tool's encouraging line above its results; it is given the newest finished clip. */hero?:(latest?:string)=>ReactNode;outputAction?:(run:Run)=>ReactNode}){
  return <ProjectRuns key={`${workspace.id}:${project.id}:${authorized}:${thread?`thread:${thread.id}`:feed?`feed:${feed.kind}`:[capabilityId??""].flat().join(",")}`} {...{workspace,project,call,canEdit,authorized,version,user,titles,capabilityId,hero,outputAction,examples,feed,linkedRunId,thread,workers,everyFailure}}/>;
}
/** Adds a video to this project's Film Studio timeline (the studio project is created on the first clip). */
function useAddToStudio(call:Call,workspaceId:string,projectId:string){
  const toast=useToast();
  return async(assetId:string,name:string)=>{
    await call(workspacePath(workspaceId,`h3-editor/project/${encodeURIComponent(`cf-${projectId}`)}/import`),"POST",{assetId,projectId,name:name.replace(/\.[a-z0-9]+$/i,"").slice(0,120)||"Clip"});toast("Added to Film Studio");
  };
}

function ProjectRuns({workspace,project,call,canEdit,authorized,version,user,titles={},capabilityId,hero,outputAction,examples,feed,linkedRunId,thread,workers,everyFailure}:Parameters<typeof TeamRuns>[0]){
  const storyboard=useStoryboardFeed(call,workspace.id,project.id,authorized,!!feed,version),[onlyCurrent,setOnlyCurrent]=useState(false);
  const [feedAssets,setFeedAssets]=useState<Asset[]>([]),[feedAssetError,setFeedAssetError]=useState("");
  const refreshFeedAssetsRef=useRef<(()=>void)|null>(null);
  const runsRef=useRef<Run[]>([]);
  const activeRunIdsRef=useRef<Set<string>>(new Set());
  const runsInFlightRef=useRef(false);
  useEffect(()=>{if(!authorized||!feed){refreshFeedAssetsRef.current=null;return;}let current=true;
    async function read(){try{const items:Asset[]=[];let cursor:string|null=null;do{const page:AssetPage=await call<AssetPage>(workspacePath(workspace.id,`assets?projectId=${encodeURIComponent(project.id)}${cursor?`&cursor=${encodeURIComponent(cursor)}`:""}`));items.push(...page.items);cursor=page.nextCursor;}while(cursor&&current);if(current){setFeedAssets(old=>unchanged(old,items));setFeedAssetError("");}}catch(e){if(current)setFeedAssetError((e as Error).message);}}
    refreshFeedAssetsRef.current=()=>{void read();};
    void read();return()=>{current=false;refreshFeedAssetsRef.current=null;};
  },[authorized,call,workspace.id,project.id,feed?.kind,version]);
  const [keepText,setKeepText]=useState<{runId:string;pictureId:string}>();
  const [viewingModel,setViewingModel]=useState<{assetId:string;url:string;title:string}|null>(null);
  const addToStudio=useAddToStudio(call,workspace.id,project.id),toast=useToast();
  const recreate=useRecreate();
  // The list holds the short record; what a run was made from comes with its own record, fetched when its details open.
  const [detail,setDetail]=useState<Record<string,Run>>({});
  const [detailAssets,setDetailAssets]=useState<Record<string,Asset>>({});
  const actions=useActionProblem(),{act,card}=actions,[removeFailed,setRemoveFailed]=useState("");
  const [loadedRuns,setRuns]=useState<Run[]>([]),[error,setError]=useState(""),[update,setUpdate]=useState(0),[canceling,setCanceling]=useState(""),[manual,setManual]=useState<Run|null>(null),[picked,setPicked]=useState<Record<string,true>>({}),[sheetOpen,setSheetOpen]=useState(false),[cloudWorkers,setCloudWorkers]=useState<Record<string,true>>({}),[localWorkers,setLocalWorkers]=useState<Record<string,true>>({});
  // Run details name the place a run happened. Only a worker row knows which ones are Comfy Cloud.
  /* The app's own worker list when it has one (a second 270 KB read slowed every chat reload); otherwise read it here. */
  useEffect(()=>{if(!authorized)return;let current=true;
    const apply=(list:Worker[])=>{const kindOf=(worker:Worker)=>(worker as Worker&{kind?:string}).kind;
      setCloudWorkers(Object.fromEntries(list.filter(worker=>kindOf(worker)==="cloud").map(worker=>[worker.id,true])));setLocalWorkers(Object.fromEntries(list.filter(worker=>kindOf(worker)==="local").map(worker=>[worker.id,true])));};
    if(workers?.length)apply(workers);else void call<Worker[]>(workspacePath(workspace.id,"workers")).then(list=>{if(current)apply(list);}).catch(()=>{});
    return()=>{current=false;};},[workspace.id,call,authorized,workers]);
  useEffect(()=>{if(!authorized)return;let current=true;let timer:ReturnType<typeof setTimeout>|undefined;
    const isHidden=()=>typeof document!=="undefined"&&document.visibilityState==="hidden";
    const clearTimer=()=>{if(timer!==undefined){clearTimeout(timer);timer=undefined;}};
    const schedule=(delayMs?:number)=>{clearTimer();if(!current||isHidden())return;if(delayMs!==undefined){timer=setTimeout(()=>void poll(),delayMs);}else if(shouldPollRuns(runsRef.current,false)){timer=setTimeout(()=>void poll(),4000);}};
    async function poll(){
      if(runsInFlightRef.current)return;
      runsInFlightRef.current=true;
      clearTimer();
      let retry=false;
      try{
        const result=await call<Run[]>(workspacePath(workspace.id,thread?`threads/${encodeURIComponent(thread.id)}/runs`:`runs?projectId=${project.id}`));
        if(current){
          const next=thread?result:feed?result.filter(run=>feed.capabilities.includes(run.capability_id)||!!run.output_content_type?.startsWith(`${feed.kind}/`)):capabilityId?result.filter(run=>[capabilityId].flat().includes(run.capability_id)):result;
          const nextActiveIds=new Set(next.filter(run=>activeRun(run.state)).map(run=>run.id));
          const finished=[...activeRunIdsRef.current].some(id=>!nextActiveIds.has(id));
          activeRunIdsRef.current=nextActiveIds;
          runsRef.current=next;
          setRuns(old=>unchanged(old,next));setError("");
          if(finished&&feed)refreshFeedAssetsRef.current?.();
        }
      }catch(e){if(current){setError((e as Error).message);retry=true;}}
      finally{if(current){runsInFlightRef.current=false;schedule(retry?5000:undefined);}}
    }
    const refresh=()=>{if(isHidden()){clearTimer();return;}void poll();refreshFeedAssetsRef.current?.();};
    const onFocus=()=>refresh();
    const onVisibility=()=>refresh();
    window.addEventListener("focus",onFocus);
    document.addEventListener("visibilitychange",onVisibility);
    void poll();
    return()=>{current=false;runsInFlightRef.current=false;clearTimer();window.removeEventListener("focus",onFocus);document.removeEventListener("visibilitychange",onVisibility);};
  },[workspace.id,project.id,call,authorized,version,update]);
  const runs=loadedRuns.filter(run=>!isTrackedMaskWorkflow(run.capability_id)||run.id===linkedRunId);
  const linkedRunReady=!!linkedRunId&&runs.some(run=>run.id===linkedRunId);
  useEffect(()=>{if(!linkedRunReady)return;const timer=setTimeout(()=>document.getElementById(`cf-run-${linkedRunId}`)?.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth",block:"center"}),80);return()=>clearTimeout(timer);},[linkedRunId,linkedRunReady]);
  const recreateById=useOpenAgain(call,workspace.id,actions);
  /* Out of memory: your own failed tile offers the same run smaller. */
  const rescue=useRescue();
  async function loadDetail(run:Run){if(detail[run.id]||(run.invocation&&!thread))return;try{const full=await call<Run>(workspacePath(workspace.id,`runs/${run.id}`));setDetail(old=>({...old,[run.id]:full}));
    /* The output file itself, so the full view gets its resolution, format and finish provenance even when the
       library feed has not loaded that asset. */
    const missing=full.output_ids.filter(id=>!feedAssets.some(asset=>asset.id===id)&&!detailAssets[id]);
    if(missing.length){const loaded=await Promise.all(missing.map(id=>call<Asset>(workspacePath(workspace.id,`assets/${encodeURIComponent(id)}`)).catch(()=>undefined)));setDetailAssets(old=>{const next={...old};for(const asset of loaded)if(asset)next[asset.id]=asset;return next;});}
  }catch{/* the details stay short; nothing else depends on them */}}
  /* A working tile in the feed keeps the shape its result will have, and that lives in the run's own record. */
  const workingRuns=feed?runs.filter(run=>activeRun(run.state)&&!run.output_ids[0]):[],workingKey=workingRuns.map(run=>run.id).join();
  useEffect(()=>{for(const run of workingRuns)void loadDetail(run);},[workingKey]);
  /** Sharpen this take: the same inputs and settings (so the same seed and draft) again, with the 2x Sharpen stage on. */
  async function sharpen(run:Run){
    if(!run.invocation||!run.worker_id)return;setCanceling(run.id);
    await act("The sharper take was not started",withKey(async key=>{await call(workspacePath(workspace.id,"runs"),"POST",sharpenRunBody(run,key));setUpdate(v=>v+1);}),run.id);setCanceling("");
  }
  /** Make 2K from this draft: redraw its kept latents at 2K without sampling the draft again. */
  async function make2k(run:Run){
    setCanceling(run.id);
    await act("The 2K take was not started",withKey(async key=>{
      const ready=run.invocation?.routeId&&run.invocation?.audioPolicy?run:await call<Run>(workspacePath(workspace.id,`runs/${run.id}`));
      if(ready!==run)setDetail(old=>({...old,[run.id]:ready}));
      await call(workspacePath(workspace.id,"runs"),"POST",make2kRunBody(ready,key,thread?.id));
      setUpdate(v=>v+1);
    }),run.id);setCanceling("");
  }
  async function post(run:Run,title:string,path:string,body?:unknown){setCanceling(run.id);await act(title,async()=>{await call(workspacePath(workspace.id,`runs/${run.id}/${path}`),"POST",body);setUpdate(v=>v+1);},run.id);setCanceling("");}
  const cancel=(run:Run)=>post(run,"The run was not cancelled","cancel");
  const resolveUnknown=(run:Run)=>post(run,"The run was not checked","resolve-unknown");
  const markFailed=(run:Run)=>post(run,"The run was not marked","resolve-unknown",{resolution:"mark_failed"});
  const exportGraph=(run:Run)=>act("The workflow was not exported",async()=>downloadJson(await call(workspacePath(workspace.id,`runs/${run.id}/workflow`)),`comfyfield-${run.id}.json`),run.id);
  const mayRemove=(run:Run)=>canEdit&&(workspace.role==="admin"||run.created_by===user.id);
  async function deleteRunRecord(run:Run){await call(workspacePath(workspace.id,`runs/${encodeURIComponent(run.id)}`),"DELETE");setRuns(old=>old.filter(item=>item.id!==run.id));}
  /* The server repeats the run and hides the failed one in the same step. */
  async function again(run:Run,consent?:RetryConsent){const made=await retryRun(call,workspace.id,run.id,consent);if(made.draftAgain)toast("The draft is made again first.");setUpdate(v=>v+1);}
  const seenImages=new Set<string>();
  const imageOutputs=runs.flatMap(run=>run.output_content_type?.startsWith("image/")?run.output_ids.map((id,index)=>({id,index,run})):[]).filter(output=>{if(seenImages.has(output.id))return false;seenImages.add(output.id);return true;});
  const pickedOutputs=imageOutputs.filter(output=>picked[output.id]);
  const sheetItems:ContactSheetItem[]=pickedOutputs.map(({id})=>({src:assetUrl(workspace.id,id)}));
  const togglePicked=(id:string)=>setPicked(old=>{const next={...old};if(next[id])delete next[id];else next[id]=true;return next;});
  const latestClip=runs.find(run=>run.state==="succeeded"&&run.output_content_type?.startsWith("video/")&&run.output_ids[0]);
  // What a run's model was given and made first, when the run kept those frames (rule 58).
  const SEEN:Record<string,string>={reference_frame:"Reference frame",reference_mask:"Reference mask",source_mask:"Clip mask",first_frame:"First frame"};
  const seenOf=(r:Run)=>((r as Run&{extras?:Array<{role:string;assetId:string}>}).extras??[]).filter(e=>SEEN[e.role]).map(e=>({src:assetUrl(workspace.id,e.assetId),label:SEEN[e.role]}));
  /* A cancelled run, and one whose result file was removed, leave the list; a failed one keeps its place (rule 36). */
  const shown=runs.filter(run=>run.state==="failed"?feedShowsFailure(run,{every:everyFailure,chat:!!thread,linked:run.id===linkedRunId}):!["canceled","cancelled"].includes(run.state)&&!(run.state==="succeeded"&&(!run.output_ids.length||!run.output_content_type)));
  const failedRuns=shown.filter(run=>run.state==="failed"),failedKey=failedRuns.map(run=>run.id).join();
  const outputKinds=useOutputKinds(call,workspace.id,!feed&&!!failedRuns.length);
  /* The start picture and the settings of a failed run live in its own record. */
  useEffect(()=>{for(const run of failedRuns)void loadDetail(run);},[failedKey]);
  const failedItem=(run:Run,inFeed:boolean)=>{const full=detail[run.id]??run,picture=startPictureId(full),offer=canEdit&&run.created_by===user.id&&isOutOfMemory(run.error)&&full.invocation?rescue(full):undefined;
    return <div className="cf-run-item" role={inFeed?undefined:"listitem"} id={inFeed?undefined:`cf-run-${run.id}`} key={run.id}>
      <FailedRunTile run={run} kind={feed?.kind??outputKinds[run.capability_id]} picture={picture?assetThumbUrl(workspace.id,picture):undefined}
        onRetry={canEdit?consent=>again(run,consent):undefined} onOpen={canEdit?recreate(full):undefined} onSmaller={offer?.go} removeFailed={removeFailed===run.id}
        onRemove={mayRemove(run)?()=>{setRemoveFailed("");void deleteRunRecord(run).catch(()=>setRemoveFailed(run.id));}:undefined}/>
    </div>;};
  /** What the full view and the details list about a run: model, quality, length, seed and where it ran. */
  // Native routes (Dreamina) name their model in the run detail.
  const factsOf=(run:Run,full:Run)=>{const modelTitle=(full as {modelTitle?:unknown}).modelTitle;return runFacts(run,{model:typeof modelTitle==="string"?modelTitle:jobQueueTitle(run.capability_id,titles),detail:full,cloud:!!cloudWorkers[run.worker_id??""]});};
  const assetById=new Map([...feedAssets,...Object.values(detailAssets)].map(asset=>[asset.id,asset]));
  /** The run's output file from the loaded assets or from the run detail's measured output list. */
  const outputAsset=(run:Run,full:Run):Asset|undefined=>{
    const known=assetById.get(run.output_ids[0]??"");
    if(known)return known;
    const out=full.outputs?.[0];
    if(!out)return undefined;
    return {id:out.id,project_id:run.project_id,name:"",media_type:"video",content_type:out.content_type??"",bytes:String(out.bytes??0),created_at:run.created_at,parent_id:null,metadata:{...(out.metadata??{}),width:out.width,height:out.height,durationSeconds:out.durationSeconds}} as Asset;
  };
  const compareUrl=(card:FeedCard)=>card.compare?{src:assetUrl(workspace.id,card.compare.assetId),name:card.compare.name}:undefined;
  const runCard=(run:Run)=>runCardFacts(detail[run.id]??run,outputAsset(run,detail[run.id]??run),titles,feed?.finishSteps);
  const assetCard=(asset:Asset)=>assetCardFacts(asset,titles,feed?.finishSteps);
  /** The quiet top-left tag on every library file: its mode when the workflow is known, else its kind. */
  /* A finished file is labelled by the workflow that made the clip, with what the Enhance steps did beside it. */
  const assetTag=(asset:Asset)=>{const generation=generationOf(asset),maker=generation?.upscale?.parentCapabilityId??generation?.capabilityId,mode=maker?feed?.modes?.[maker]:undefined,base=mode??(asset.media_type==="video"?"Video":asset.media_type==="image"?"Image":asset.media_type==="audio"?"Audio":asset.media_type==="model3d"?"3D":"Media");return feedModeLabel(base,finishWords(generation?.upscale,feed?.finishSteps,false))!;};
  /** File names in plain words: "RelayVSR x2 int8", "RelayVSR Flash VAE". */
  const modelLabel=(name:string)=>{
    const base=name.split("/").pop()?.replace(/\.(safetensors|ckpt|gguf|pth|bin)$/i,"")??name;
    const known:Record<string,string>={"relayvsr_x2_lightx2v_int8_convrot":"RelayVSR x2 int8","relayvsr_flash_vae_x2_fp32":"RelayVSR Flash VAE"};
    return known[base]??base.replace(/[_-]+/g," ").replace(/\b\w/g,letter=>letter.toUpperCase());
  };
  const richFacts=(run:Run,full:Run,output:Asset|undefined)=>{
    const facts:Array<{label:string;value:ReactNode}>=[...factsOf(run,full)];
    const generation=generationOf(output)??generationOf(full.outputs?.[0] as Asset|undefined);
    const up=generation?.upscale,controls=full.invocation?.controls??{};
    if(up?.scale){
      const source=assetById.get(up.sourceAssetId??"");
      const sourceShape=up.sourceWidth&&up.sourceHeight?`${up.sourceWidth}×${up.sourceHeight}`:assetSize(source);
      facts.push({label:"Source",value:[jobQueueTitle(up.parentCapabilityId??"",titles),sourceShape,up.sourceDurationSeconds?`${up.sourceDurationSeconds.toFixed(1)} s`:undefined,up.parentSeconds?`rendered in ${up.parentSeconds} s`:undefined].filter(Boolean).join(" · ")});
      facts.push(...upscaleFactsFor(output,titles,generation));
      const settings=[controls.scale!==undefined?`×${controls.scale}`:undefined,controls.detail!==undefined?`detail ${controls.detail}`:undefined,controls.decoder,controls.color_fix&&controls.color_fix!=="none"?controls.color_fix:undefined,controls.kernels].filter(Boolean).join(" · ");
      if(settings)facts.push({label:"Settings",value:settings});
    }else facts.push(...upscaleFactsFor(output,titles,generation));
    const format=assetFormat(output);
    if(format)facts.push({label:"Output",value:format});
    if(full.models?.length)facts.push({label:"Models",value:full.models.map(modelLabel).join(", ")});
    return facts;
  };
  const runItem=(run:Run,inFeed=false,viewerCompare?:{src:string;name:string})=>{if(run.state==="failed")return failedItem(run,inFeed);const state=runLabel[run.state]??run.state,full=detail[run.id]??run;const output=outputAsset(run,full);const runGeneration=generationOf(output)??generationOf(full.outputs?.[0] as Asset|undefined);const sibling=runGeneration?.upscaled,finished=finishWords(runGeneration?.upscale??(sibling?{scale:sibling.scale,capabilityId:sibling.capabilityId}:undefined),feed?.finishSteps,false);const baseMode=feed?.modes?.[run.capability_id];const modelTitle=jobQueueTitle(run.capability_id,titles);return <div className="cf-run-item" role={inFeed?undefined:"listitem"} id={inFeed?undefined:`cf-run-${run.id}`} key={run.id} onDragStart={event=>{if(run.output_content_type)event.dataTransfer.setData(ASSET_TYPE_DRAG,run.output_content_type);}}><HistoryItem media={run.output_ids[0]?run.output_content_type==="model/gltf-binary"?<LazyModel url={assetUrl(workspace.id,run.output_ids[0])} label={modelTitle} onOpen={()=>setViewingModel({assetId:run.output_ids[0],url:assetUrl(workspace.id,run.output_ids[0]),title:modelTitle})}/>:run.output_content_type?.startsWith("image/")?<FeedImage src={assetThumbUrl(workspace.id,run.output_ids[0])} full={assetUrl(workspace.id,run.output_ids[0])} alt={`${modelTitle} result`}/>:run.output_content_type?.startsWith("audio/")?<audio controls preload="metadata" src={assetUrl(workspace.id,run.output_ids[0])}/>:run.output_content_type?.startsWith("video/")?<video draggable={false} controls={!inFeed} preload="metadata" src={`${assetUrl(workspace.id,run.output_ids[0])}#t=0.1`}/>:<Meta>Output is available in Downloads</Meta>:<RunDevelop workspaceId={workspace.id} run={run} cancelling={canceling===run.id||run.state==="cancel_requested"} onCancel={canEdit&&activeRun(run.state)&&(workspace.role==="admin"||run.created_by===user.id)?()=>void cancel(run):undefined}/>} model={modelTitle} shape={run.output_content_type==="model/gltf-binary"?1:(run.output_aspect??(inFeed&&!run.output_ids[0]?runShape(full.invocation?.controls):undefined))} mode={feedModeLabel(baseMode,finished)} viewerCompare={viewerCompare} prompt={String(full.invocation?.controls?.prompt??"")} onOpenDetails={()=>void loadDetail(run)} onDelete={canEdit?()=>deleteRunRecord(run):undefined} meta={<StatusText tone={runTone(run.state)}>{state}</StatusText>} date={new Date(run.created_at).toLocaleString()} actions={<>
      {canEdit&&activeRun(run.state)&&run.state!=="cancel_requested"&&(workspace.role==="admin"||run.created_by===user.id)&&<Button variant="secondary" aria-label={`Cancel run ${run.id}`} disabled={canceling===run.id} onClick={()=>void cancel(run)}>Cancel</Button>}
      {canEdit&&needsReconciliation(run)&&(workspace.role==="admin"||run.created_by===user.id)&&<Button variant="secondary" aria-label={`Resolve run ${run.id}`} disabled={canceling===run.id} onClick={()=>void resolveUnknown(run)}>Resolve</Button>}
      {canEdit&&needsReconciliation(run)&&(workspace.role==="admin"||run.created_by===user.id)&&<Button variant="ghost" aria-label={`Mark run ${run.id} failed`} disabled={canceling===run.id} onClick={()=>setManual(run)}>Mark not accepted</Button>}
      {imageOutputs.filter(output=>output.run.id===run.id).map(output=><Button variant="ghost" key={output.id} aria-label={`${picked[output.id]?"Remove":"Add"} image ${output.index+1} of run ${run.id} ${picked[output.id]?"from":"to"} contact sheet`} onClick={()=>togglePicked(output.id)}>{picked[output.id]?"Remove from sheet":`Add to sheet${run.output_ids.length>1?` ${output.index+1}`:""}`}</Button>)}
      {run.output_ids.map((id,i)=><LinkButton variant="secondary" key={id} href={assetUrl(workspace.id,id,true)}>Download{run.output_ids.length>1?` ${i+1}`:""}</LinkButton>)}
      {canOpenRunInNodes(run,localWorkers)&&<LinkButton variant="secondary" href={`#nodes/run/${encodeURIComponent(run.id)}`}>Open in Nodes</LinkButton>}
      {/* The tool's own next steps (Edit image, Use in video) live here, in the result's details, never under the content. */}
      {run.state==="succeeded"&&outputAction?.(run)}
      {canEdit&&canMake2k(full)&&!cloudWorkers[run.worker_id!]&&<Button data-once variant="secondary" disabled={canceling===run.id} onClick={()=>void make2k(full)}>Make 2K</Button>}
      {canEdit&&run.state==="succeeded"&&full.invocation&&full.worker_id&&full.invocation.controls.sharpen!==true&&capabilityHasControl(run.capability_id,"sharpen")&&<Button data-once variant="secondary" disabled={canceling===run.id} onClick={()=>void sharpen(full)}>Sharpen this take</Button>}
      {canEdit&&user.localSingleUser&&run.state==="succeeded"&&output?.content_type?.startsWith("video/")&&<Button variant="secondary" onClick={()=>void act("The video was not added to Film Studio",()=>addToStudio(output.id,output.name),run.id)}>Add to Film Studio</Button>}
      {/* Keep text: lettering from the start picture tracked onto every frame (local app only, Pad DOC-1343). */}
      {canEdit&&user.localSingleUser&&run.state==="succeeded"&&full.invocation?.inputs.start_image&&output?.content_type?.startsWith("video/")&&<Button variant="secondary" onClick={()=>setKeepText({runId:run.id,pictureId:full.invocation!.inputs.start_image})}>Keep text</Button>}
      {run.capability_id!==EXACT_COLOUR_CAPABILITY&&<Button variant="ghost" disabled={run.state==="pending"} onClick={()=>void exportGraph(run)}>Export workflow</Button>}
    </>} onRecreate={recreate(full)??(run.state==="succeeded"&&run.output_ids.length&&run.capability_id!==EXACT_COLOUR_CAPABILITY?()=>void recreateById(run.id):undefined)} inputs={visibleRunInputs(workspace.id,full)} facts={richFacts(run,full,output)} details={<>{full.capability_id==="scail2-character-replace"&&full.invocation&&<RunReferenceInspection workspace={workspace.id} run={full} call={call}/>}{seenOf(full).length>0&&<FrameStrip label="What the model saw" items={seenOf(full)}/>}{run.error?<ClampText text={run.error} lines={2} title="Why this run failed"/>:null}<Meta parts={[`Version ${run.capability_version}`,run.id]}/></>}/>{run.capability_id==="wan22-flf2v-14b"&&run.state==="succeeded"&&run.output_ids[0]&&<RunFrameInspection workspace={workspace.id} runId={run.id} call={call} authorized={authorized} canEdit={canEdit}/>}{card(run.id)}</div>;};
  const runTiles=shown.map(run=>runItem(run,false,compareUrl(runCard(run))));
  /* The shared feed: every result of this kind in the project, newest first, the finished storyboard films among
     them, packed as a mosaic. The open app's results are marked, and can be shown alone. */
  const feedRuns=feed?shown.filter(run=>!storyboard.hidden.has(run.id)&&(!onlyCurrent||!!feed.current?.includes(run.capability_id))):[];
  /* A finish run that already sits as its parent result's first output is the same file: show the parent card only. */
  const feedRunIds=new Set(feedRuns.map(run=>run.id));
  const visibleFeedRuns=feedRuns.filter(run=>{
    const output=outputAsset(run,detail[run.id]??run);
    const parent=generationOf(output)?.upscale?.parentRunId;
    return !(parent&&parent!==run.id&&feedRunIds.has(parent));
  });
  const feedFilms=feed?.kind==="video"&&!onlyCurrent?storyboard.films.filter(film=>film.assetId):[];
  const represented=new Set([...visibleFeedRuns.flatMap(run=>run.output_ids),...feedFilms.flatMap(film=>film.assetId?[film.assetId]:[])]);
  const feedLibrary=feed&&!onlyCurrent?libraryFeedAssets(feedAssets,feed.kind,represented,feed.hiddenCapabilities):[];
  const feedItems=[...visibleFeedRuns.map(run=>({at:run.created_at,run,film:undefined,asset:undefined})),...feedFilms.map(film=>({at:film.createdAt,run:undefined,film,asset:undefined})),...feedLibrary.map(asset=>({at:asset.created_at,run:undefined,film:undefined,asset}))].sort((a,b)=>b.at.localeCompare(a.at));
  /* Uploads, references and films go like results do: the server deletes the file, or hides it when a run still needs it. */
  const removeAsset=canEdit?(id:string)=>()=>act("The file was not deleted",async()=>{await call(workspacePath(workspace.id,`assets/${encodeURIComponent(id)}`),"DELETE");setFeedAssets(old=>old.filter(asset=>asset.id!==id));setUpdate(v=>v+1);}):undefined;
  /* Examples continue the project feed in the same grid, so one own clip never sits alone in a block above them. */
  /* One block per day, newest first; the All / This app filter stays on the first day's header, examples follow. */
  const feedTile=(item:typeof feedItems[number],index:number)=>item.run
      ?<MosaicTile key={item.run.id} id={`cf-run-${item.run.id}`} accent={mosaicAccent(index)} aspect={feed!.kind==="image"?1:16/9} current={!!feed!.current?.includes(item.run.capability_id)}>{runItem(item.run,true,compareUrl(runCard(item.run)))}</MosaicTile>
      :item.film?<MosaicTile key={item.film.id} accent={mosaicAccent(index)}><ResultTile caption={item.film.board} onDelete={removeAsset?.(item.film.assetId!)} deleteTitle="Delete this film?" dragAsset={{id:item.film.assetId!,url:assetUrl(workspace.id,item.film.assetId!),contentType:"video/mp4"}}><video aria-label={`Film ${item.film.board}`} controls preload="metadata" draggable={false} src={assetUrl(workspace.id,item.film.assetId!)}/></ResultTile></MosaicTile>
      :<MosaicTile key={item.asset!.id} accent={mosaicAccent(index)} aspect={feed!.kind==="image"?1:16/9} shape={assetShape(item.asset!)}><ResultTile caption={assetTag(item.asset!)} onRecreate={canEdit?withRun(recreatableRunId(item.asset!,runs),recreateById):undefined} onDelete={removeAsset?.(item.asset!.id)} viewerCompare={compareUrl(assetCard(item.asset!))} dragAsset={{id:item.asset!.id,url:assetUrl(workspace.id,item.asset!.id),contentType:item.asset!.content_type}}>{feed!.kind==="image"?<FeedImage src={assetThumbUrl(workspace.id,item.asset!.id)} full={assetUrl(workspace.id,item.asset!.id)} alt={item.asset!.name}/>:<LazyVideo controls={false} autoPlay={false} draggable={false} src={assetUrl(workspace.id,item.asset!.id)} label={item.asset!.name}/>}</ResultTile></MosaicTile>;
  const feedDays=groupByDay(feedItems,item=>item.at);
  const feedView=feed&&(feedItems.length||examples?<>
    <DayRail days={feedDays.map(day=>day.label)}/>
    {feedDays.map((day,dayIndex)=>{const offset=feedDays.slice(0,dayIndex).reduce((sum,d)=>sum+d.items.length,0);return <div key={day.label} id={dayAnchor(day.label)} className="cf-day"><MosaicGrid label={`${day.label}: ${feed.kind==="video"?"All videos in this project":"All images in this project"}`} maxColumns={feed.kind==="image"?3:undefined} head={{start:day.label,end:dayIndex===0?feed.current?.length?<SegmentedTabs quiet label="Show" value={onlyCurrent?"app":"all"} onChange={value=>setOnlyCurrent(value==="app")} items={[{id:"all",label:"All"},{id:"app",label:"This app"}]}/>:undefined:undefined}}>
      {day.items.map((item,index)=>feedTile(item,offset+index))}
    </MosaicGrid></div>;})}
    {examples&&<MosaicGrid label="Examples" maxColumns={feed.kind==="image"?3:undefined} head={feedItems.length?{start:"Examples"}:undefined}><ExampleTiles inMosaic kind={examples} videoSources={examples==="video"?LIBRARY_EXAMPLE_VIDEOS:undefined}/></MosaicGrid>}
  </>:<Meta>{feed.kind==="video"?"No videos yet. Every video you make in any video app appears here.":"No images yet. Every image you make in any image app appears here."}</Meta>);

  return <Block label="Project runs">{hero?.(latestClip?assetUrl(workspace.id,latestClip.output_ids[0]):undefined)}{error&&<ProblemCard title="The results were not refreshed" text={plainProblem(error).text} details={error} action={{label:"Try again",onClick:()=>setUpdate(v=>v+1)}}/>}
    {card("")}{!shown.length&&!examples&&!thread&&!error&&<Meta>{capabilityId?"Nothing here yet. What you make with this tool shows up here.":"Nothing here yet. Make a picture or a video and it shows up here."}</Meta>}
    {pickedOutputs.length>0&&<Toolbar><Button variant="secondary" onClick={()=>setSheetOpen(true)}>Contact sheet · {pickedOutputs.length}</Button><Button variant="ghost" onClick={()=>{setPicked({});setSheetOpen(false);}}>Clear</Button></Toolbar>}
    {feedAssetError&&<ProblemCard title="Your files were not refreshed" text={plainProblem(feedAssetError).text} details={feedAssetError} action={{label:"Try again",onClick:()=>refreshFeedAssetsRef.current?.()}}/>}
    {thread?thread.arrange(shown.map(run=>({run,tile:runItem(run,true,compareUrl(runCard(run)))}))):feed?feedView:examples?<ExampleTiles kind={examples} leading={runTiles} leadingCount={shown.length} videoSources={examples==="video"&&promoReelForCapability(capabilityId)?[...new Set([...FEATURED_VIDEO_EXAMPLES,...SQUAREHEAD_EXAMPLE_VIDEOS,promoReelForCapability(capabilityId)!])]:undefined}/>:<ResultGrid count={shown.length} aspect={0} label="Project runs">{runTiles}</ResultGrid>}
    {keepText&&<KeepTextDialog open workspaceId={workspace.id} projectId={project.id} runId={keepText.runId} pictureId={keepText.pictureId} call={call} onClose={()=>setKeepText(undefined)} onDone={()=>setUpdate(v=>v+1)}/>}
    <Dialog wide open={!!viewingModel} title={viewingModel?.title??"3D model"} onClose={()=>setViewingModel(null)} footer={<><LinkButton variant="secondary" href={viewingModel?`#3d/viewer/${viewingModel.assetId}`:"#3d/viewer"} onClick={()=>setViewingModel(null)}>Open in 3D viewer</LinkButton><Button onClick={()=>setViewingModel(null)}>Close</Button></>}>
      {viewingModel&&<Suspense fallback={<OrbitLoader/>}><ModelPreview url={viewingModel.url} size="dialog"/></Suspense>}
    </Dialog>
    <Dialog wide open={authorized&&sheetOpen&&sheetItems.length>0} title="Selected results" onClose={()=>setSheetOpen(false)} footer={<Button variant="secondary" onClick={()=>setSheetOpen(false)}>Close</Button>}>
      <ContactSheet items={sheetItems} title={`Selected results · ${project.name}`} fileName={`selected-results-${project.id.slice(0,8)}.png`}/>
    </Dialog>
    <ConfirmDialog open={!!manual} title="Mark submission not accepted?" text="First verify that the worker or SDK proxy did not accept this submission. This closes the ledger record and discards reserved outputs; it does not stop an unknown external job." confirmLabel="Mark not accepted" busy={canceling===manual?.id} onCancel={()=>setManual(null)} onConfirm={()=>{const run=manual;setManual(null);if(run)void markFailed(run);}}/>
  </Block>;
}

export function TeamLibrary({screen,workspace,project,call,canEdit,authorized,version,user,titles,videoEditReady,onEditVideo}:{screen:LibraryScreen;workspace:Workspace;project:Project;call:Call;canEdit:boolean;authorized:boolean;version:number;user:User;titles?:RunTitles;videoEditReady:boolean;onEditVideo:(asset:Asset)=>void}){
  /* This project, or every project of the workspace; uploads always go to the open project. */
  const scope=useLibraryScope(),phone=usePhone();
  const scopeQuery=scope==="all"?"":`projectId=${project.id}&`;
  /* Files of workflows that only make a step for another tool (SAM part grids, probe frames) are working files. */
  const [hidden,setHidden]=useState<ReadonlySet<string>>(()=>new Set());
  useEffect(()=>{if(!authorized)return;let live=true;void call<Catalogue>(workspacePath(workspace.id,"catalogue")).then(list=>{if(live)setHidden(feedHiddenIds(list));}).catch(()=>{});return()=>{live=false;};},[authorized,call,workspace.id]);
  const [density]=useDensity();
  /* Pictures or videos only, over what is on screen: examples and files alike. */
  const [medium,setMedium]=useState<"all"|"image"|"video">("all");
  const [unavailable,setUnavailable]=useState<Set<string>>(()=>new Set()),[showUnavailable,setShowUnavailable]=useState(false),[previewRetry,setPreviewRetry]=useState(0);
  useEffect(()=>{setUnavailable(new Set());setShowUnavailable(false);},[workspace.id,project.id]);
  const [assets,setAssets]=useState<Asset[]>([]),[cursor,setCursor]=useState<string|null>(null),[error,setError]=useState(""),[pending,setPending]=useState<{file:File;src:string;kind:"image"|"video"|"audio";state:"uploading"|"failed";reason?:string}|null>(null),actions=useActionProblem(),{act,card}=actions,[busy,setBusy]=useState(false),[update,setUpdate]=useState(0),[viewing,setViewing]=useState<Asset|null>(null),[deleting,setDeleting]=useState<Pick<Asset,"id"|"name">|null>(null),[deletingId,setDeletingId]=useState(""),[deleteError,setDeleteError]=useState(""),[pendingDeletion,setPendingDeletion]=useState<Pick<Asset,"id"|"name">|null>(null);
  useEffect(()=>{if(!authorized)return;let current=true;void call<AssetPage>(workspacePath(workspace.id,`assets?${scopeQuery}`)).then(page=>{if(current){setAssets(page.items);setCursor(page.nextCursor);setPendingDeletion(page.pendingDeletion??null);setError("");}}).catch(e=>{if(current)setError((e as Error).message);});return()=>{current=false;};},[workspace.id,project.id,call,authorized,version,update,scopeQuery]);
  /* Which run made each file, so a generated file offers Recreate like its run does. */
  const [madeBy,setMadeBy]=useState<Run[]>([]),recreateById=useOpenAgain(call,workspace.id,actions);
  useEffect(()=>{if(!authorized)return;let current=true;void call<Run[]>(workspacePath(workspace.id,`runs?projectId=${project.id}`)).then(list=>{if(current)setMadeBy(list.filter(run=>run.state==="succeeded"));}).catch(()=>{});return()=>{current=false;};},[workspace.id,project.id,call,authorized,version,update]);
  const viewingRunId=viewing?producerRunId(viewing,madeBy):undefined;
  const [viewingRun,setViewingRun]=useState<Run|null>(null);
  /* Compare in the Library too: an upscale with its original, an image edit with the picture it started from. */
  const viewingPair=viewing?(assetCardFacts(viewing,{}).compare??(viewingRun?runCardFacts(viewingRun,viewing,{}).compare:undefined)):undefined;
  const viewingCompare=viewingPair?{src:assetUrl(workspace.id,viewingPair.assetId),name:viewingPair.name}:undefined;
  useEffect(()=>{setViewingRun(null);if(!viewingRunId)return;let current=true;void call<Run>(workspacePath(workspace.id,`runs/${encodeURIComponent(viewingRunId)}`)).then(run=>{if(current)setViewingRun(run);}).catch(()=>{});return()=>{current=false;};},[viewingRunId,workspace.id,call]);
  const kindOf=(file:File)=>file.type.startsWith("video/")?"video" as const:file.type.startsWith("audio/")?"audio" as const:"image" as const;
  async function send(file:File){try{await uploadAsset(call,workspace.id,project.id,file);setPending(old=>{if(old)URL.revokeObjectURL(old.src);return null;});setUpdate(v=>v+1);}catch(e){setPending(old=>old?{...old,state:"failed",reason:(e as Error).message}:old);}}
  function pick(file:File|null){if(!file)return;setPending({file,src:URL.createObjectURL(file),kind:kindOf(file),state:"uploading"});void send(file);}
  function retry(){if(!pending)return;setPending({...pending,state:"uploading"});void send(pending.file);}
  function dismiss(){setPending(old=>{if(old)URL.revokeObjectURL(old.src);return null;});}
  async function more(){if(!cursor)return;setBusy(true);await act("More files were not loaded",async()=>{const page=await call<AssetPage>(workspacePath(workspace.id,`assets?${scopeQuery}cursor=${encodeURIComponent(cursor)}`));setAssets(old=>[...old,...page.items]);setCursor(page.nextCursor);},"more");setBusy(false);}
  /* One delete for a file, from its card's X and from its full view (which confirms and closes itself). */
  const deleteAsset=async(id:string)=>{await call(workspacePath(workspace.id,`assets/${encodeURIComponent(id)}`),"DELETE");setAssets(old=>old.filter(asset=>asset.id!==id));setUpdate(v=>v+1);};
  async function removeAsset(){if(!deleting||!canEdit)return;setDeletingId(deleting.id);setDeleteError("");try{await deleteAsset(deleting.id);if(viewing?.id===deleting.id)setViewing(null);setDeleting(null);setPendingDeletion(null);}catch(e){setDeleteError((e as Error).message);}finally{setDeletingId("");}}
  /* A finish output is reachable through its result card and the comparison; the file grid shows the source, not both. */
  const visibleAssets=newestMediaFirst(assets).filter(asset=>isEndResultAsset(asset,hidden)&&!generationOf(asset)?.upscale&&(showUnavailable||!unavailable.has(asset.id))&&(medium==="all"||asset.media_type===medium));
  const viewableAssets=visibleAssets.filter(asset=>/^(image|video)\//.test(asset.content_type));
  const addToStudio=useAddToStudio(call,workspace.id,project.id);
  const libraryCard=(asset:Asset)=>{
        const image=asset.content_type.startsWith("image/"),video=asset.content_type.startsWith("video/"),model=asset.content_type==="model/gltf-binary",viewable=image||video||model,src=assetUrl(workspace.id,asset.id);
        const onUnavailable=()=>setUnavailable(old=>old.has(asset.id)?old:new Set([...old,asset.id]));
        return <MediaCard quiet tag={fileTag(asset)} dragAsset={{id:asset.id,url:src,contentType:asset.content_type}} key={asset.id} onRecreate={canEdit&&(image||video)?withRun(recreatableRunId(asset,madeBy),recreateById):undefined} media={image?<MediaPreview key={`${src}:${previewRetry}`} src={src} small={assetThumbUrl(workspace.id,asset.id)} kind="image" lazy onUnavailable={onUnavailable}/>:video?<MediaPreview key={`${src}:${previewRetry}`} src={`${src}#t=0.1`} kind="video" alt={asset.name} onUnavailable={onUnavailable}/>:model?<LazyModel url={src} label={asset.name}/>:<audio controls preload="metadata" src={src}/>} viewLabel={`View ${asset.name}`} onView={viewable?()=>{if(model)location.hash=`3d/viewer/${asset.id}`;else setViewing(asset);}:undefined} info={<><span>{asset.name}</span><Meta parts={[asset.content_type,asset.media_type==="mask"?"Validated mask":asset.parent_id&&"New version"]}/></>} detailsTitle={asset.name} details={<FileDetails call={call} workspaceId={workspace.id} assetId={asset.id} asset={asset} runId={producerRunId(asset,madeBy)} titles={titles??{}}/>} actions={<>
          {(viewable||asset.content_type.startsWith("audio/"))&&<IconButton label={`View ${asset.name}`} onClick={()=>{if(model)location.hash=`3d/viewer/${asset.id}`;else setViewing(asset);}}><Eye size={14}/></IconButton>}
          {model&&canEdit&&<><IconButton label="Texture" onClick={()=>{location.hash=`3d/texture/${asset.id}`;}}><Palette size={14}/></IconButton><IconButton label="Mesh tools" onClick={()=>{location.hash=`3d/mesh/${asset.id}`;}}><Boxes size={14}/></IconButton></>}{image&&canEdit&&<IconButton label="Create 3D" onClick={()=>{location.hash=`3d/image/auto/${asset.id}`;}}>3D</IconButton>}{image&&canEdit&&<IconButton label={`Edit ${asset.name}`} onClick={()=>{location.hash=`imageedit/${asset.id}`;}}><Pencil size={14}/></IconButton>}
          {video&&canEdit&&videoEditReady&&<IconButton label={`Edit ${asset.name}`} onClick={()=>onEditVideo(asset)}><Pencil size={14}/></IconButton>}
          {video&&canEdit&&user.localSingleUser&&asset.project_id===project.id&&<IconButton label="Add to Film Studio" onClick={()=>void act("The video was not added to Film Studio",()=>addToStudio(asset.id,asset.name))}><Clapperboard size={14}/></IconButton>}
          <LinkButton variant="secondary" aria-label={`Download ${asset.name}`} href={assetUrl(workspace.id,asset.id,true)}><Download size={14}/></LinkButton>
        </>} onRemove={canEdit&&deletingId!==asset.id?()=>{setDeleteError("");setDeleting(asset);}:undefined} removeLabel={`Delete ${asset.name}`}/>;
};
  return <><Block label="Project library">{canEdit&&pendingDeletion&&!deleting&&<Notice priority={25} title="Finish removing a file" actions={<Button onClick={()=>{setDeleteError("");setDeleting(pendingDeletion);}}>Finish removal</Button>}>Its stored copy still needs cleanup. Retry to complete the removal.</Notice>}{error&&<ProblemCard title="The library was not loaded" text={plainProblem(error).text} details={error} action={{label:"Try again",busy,onClick:()=>setUpdate(v=>v+1)}}/>}{card("")}<SectionHeader large title={screen.tab==="runs"?"Runs":"Files"} end={<>{screen.tab!=="runs"&&<SegmentedTabs quiet label="Kind" value={medium} onChange={setMedium} items={[{id:"all",label:"All"},{id:"image",label:"Pictures"},{id:"video",label:"Videos"}]}/>}{/* On a phone the project sheet holds this choice, so the screen has one row of filters. */!phone&&<SegmentedTabs quiet label="Show" value={scope} onChange={value=>chooseLibraryScope(value==="all"?"all":"project")} items={[{id:"project",label:"This project"},{id:"all",label:"All projects"}]}/>}</>}/>{screen.tab==="runs"?<TeamRuns {...{workspace,project,call,canEdit,authorized,version,user,titles}} linkedRunId={screen.linkedRunId} everyFailure/>:<>
    
    {!!unavailable.size&&<Notice priority={20} title="Some previews aren't available" actions={<><Button variant="secondary" onClick={()=>{setUnavailable(new Set());setShowUnavailable(false);setPreviewRetry(value=>value+1);}}>Try again</Button><Button variant="ghost" onClick={()=>setShowUnavailable(value=>!value)}>{showUnavailable?"Hide unavailable":"Show unavailable"}</Button></>}>The files haven't been deleted.</Notice>}
    {!assets.length&&!pending?(canEdit||error?null:<EmptyState stage icon={<ImageIcon size={18}/>} title="No shared media yet" text="Nothing has been shared with this project."/>)
    :<><DayRail days={groupByDay(visibleAssets,asset=>asset.created_at).map(day=>day.label)}/>{groupByDay(visibleAssets,asset=>asset.created_at).concat(visibleAssets.length?[]:[{label:"",items:[]}]).map((day,dayIndex)=><Fragment key={day.label||"new"}>
      {day.label&&<div id={dayAnchor(day.label)}><SectionHeader title={day.label}/></div>}
      <div className={`ds-grid cf-library-grid ${densityColumnsClass(density,assets.length+(pending?1:0)+(canEdit?1:0))}`}>
      {dayIndex===0&&<>
      {canEdit&&<UploadSlot tile label="Add media" hint="Image, video or audio" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,audio/wav,audio/mpeg" kinds={["image","video","audio"]} disabled={pending?.state==="uploading"} onFile={pick}/>}
      {pending&&(pending.state==="failed"?<ProblemCard size="tile" title="The file was not added" text={plainProblem(pending.reason??"").text} details={pending.reason} action={{label:"Try again",onClick:retry}} onDismiss={dismiss} picture={pending.kind==="image"?pending.src:undefined}/>:<UploadTile src={pending.src} kind={pending.kind} state={pending.state}/>)}
      </>}
      {day.items.map(libraryCard)}
    </div></Fragment>)}</>}
    {cursor&&<Button variant="secondary" disabled={busy} onClick={()=>void more()}>Load more</Button>}{card("more")}
    {/* An empty library starts with Add media as the first tile of the examples, never as a box above them. */}
    {medium!=="image"&&<ExampleTiles kind="video" videoSources={LIBRARY_EXAMPLE_VIDEOS} leading={!assets.length&&!pending&&canEdit?<UploadSlot tile label="Add media" hint="Image, video or audio" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,audio/wav,audio/mpeg" kinds={["image","video","audio"]} onFile={pick}/>:undefined} leadingCount={!assets.length&&!pending&&canEdit?1:0}/>}
    {medium!=="video"&&<ExampleTiles kind="image" imageSources={SQUAREHEAD_EXAMPLE_IMAGES}/>}
  </>}</Block>
  <MediaViewer open={!!viewing&&!viewing.content_type.startsWith("audio/")} src={viewing?assetUrl(workspace.id,viewing.id):""} name={viewing?.name??""} compare={viewingCompare} mediaType={viewing?.content_type.startsWith("video/")?"video":"image"} onClose={()=>setViewing(null)} onNavigate={direction=>setViewing(current=>adjacentItem(viewableAssets,asset=>asset.id===current?.id,direction)??current)} onRecreate={canEdit&&!viewing?.metadata?.exactRecolour?withRun(viewingRunId,recreateById):undefined} onDelete={canEdit&&viewing?()=>deleteAsset(viewing.id):undefined} info={viewingRun?<MediaViewerInfo model={jobQueueTitle(viewingRun.capability_id,titles??{})} inputs={visibleRunInputs(workspace.id,viewingRun)} prompt={String(viewingRun.invocation?.controls?.prompt??"")} facts={[...(viewing?upscaleFactsFor(viewing,titles??{}):[]),...runFacts(viewingRun,{model:jobQueueTitle(viewingRun.capability_id,titles??{})}).slice(1)]} date={new Date(viewingRun.created_at).toLocaleString()}/>:undefined}/>
  <Dialog open={!!viewing&&viewing.content_type.startsWith("audio/")} title={viewing?.name??"Audio preview"} onClose={()=>setViewing(null)} footer={<Button variant="ghost" onClick={()=>setViewing(null)}>Close</Button>}>{viewing&&<Suspense fallback={null}><SpeechAudioPlayer key={viewing.id} workspace={workspace.id} asset={viewing}/></Suspense>}</Dialog>
  <ConfirmDialog open={!!deleting} title="Delete this file?" text={deleting?`${deleting.name} will be removed from your library. If a project still needs the file, its stored copy and references will be retained.`:""} confirmLabel={deleteError?"Retry deletion":"Delete file"} error={deleteError} busy={!!deletingId} onCancel={()=>setDeleting(null)} onConfirm={()=>void removeAsset()}/>
  </>;
}

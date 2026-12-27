import {useCallback,useEffect,useMemo,useRef,useState,type DragEvent} from "react";
import {Scissors} from "lucide-react";
import {Block,Button,EmptyState,GenerateButton,LinkButton,MediaCard,Meta,Notice,Panel,PanelSection,ResultSlot,StatusText,ToggleRow,Toolbar,TrimTimeline} from "../../ds";
import {TeamChoice} from "../TeamChoice";
import {TeamMediaInput} from "../TeamMediaInput";
import {AssetQuickPick} from "../AssetQuickPick";
import {ApiError,assetUrl,mergeAssets,uploadAsset,workspacePath,type Asset,type AssetPage,type Call,type Project,type Workspace} from "../api";
import {ForwardExtensionFields} from "./ForwardExtensionFields";
import {VideoCropDialog} from "./VideoCropDialog";
import {pendingVideoEditKey,readPendingVideoEdit,type PendingVideoEdit} from "./pending";
import {buildVideoEditRequest,defaultVideoEditDraft,draftFromVideoEditJob,planRequest,previewSeconds,videoEditActive,videoEditDraftIssues,type VideoEditDraft,type VideoEditJob,type VideoEditPlan,type VideoEditRequirements} from "./state";
import {ToolHero} from "../heroes";
import {ProductionContent} from "../ProductionWorkspace";
import {WorkflowDescription} from "../workflow-info";
import "./video-edit.css";

const tone=(state:string)=>state==="succeeded"?"ok" as const:state==="failed"||state==="canceled"||state==="stitch_failed"?"warn" as const:videoEditActive(state)?"active" as const:"idle" as const;
const assetDrag="application/x-comfyfield-asset";

export function VideoEditStudio({workspace,project,call,requirements,onChanged,userId="local",extensionWorkerId,maxGenerationFrames=81,canEdit=true,initialAssetId}:{workspace:Workspace;project:Project;call:Call;requirements:VideoEditRequirements;onChanged:()=>void;userId?:string;extensionWorkerId?:string;maxGenerationFrames?:number;canEdit?:boolean;initialAssetId?:string}){
  const [assets,setAssets]=useState<Asset[]>([]),[draft,setDraft]=useState<VideoEditDraft>(defaultVideoEditDraft),[plan,setPlan]=useState<VideoEditPlan|null>(null),[job,setJob]=useState<VideoEditJob|null>(null);
  const initialAssetApplied=useRef<string>();
  const [historyLoaded,setHistoryLoaded]=useState(false);
  const [error,setError]=useState(""),[busy,setBusy]=useState(false),[uploading,setUploading]=useState(false),[inspecting,setInspecting]=useState(false),[pickerSignal,setPickerSignal]=useState(0),[history,setHistory]=useState<VideoEditJob[]>([]),[refreshJob,setRefreshJob]=useState(0);
  const [cropOpen,setCropOpen]=useState(false);
  const [assetCursor,setAssetCursor]=useState<string|null>(null),[loadingAssets,setLoadingAssets]=useState(false),[assetPageError,setAssetPageError]=useState("");
  const assetEpoch=useRef(0),selectionEpoch=useRef(0),loadingAssetsRef=useRef(false);
  const storageKey=pendingVideoEditKey(userId,workspace.id,project.id);
  const [pending,setPending]=useState<PendingVideoEdit|null>(()=>typeof sessionStorage==="undefined"?null:readPendingVideoEdit(sessionStorage,storageKey));
  const locked=busy||!!pending||!!job&&videoEditActive(job.state),extending=Number(draft.extensionFrames??0)>0;
  const clearPending=()=>{sessionStorage.removeItem(storageKey);setPending(null);};
  const engine=requirements.forwardExtension.engine==="h3"?"h3":"vace";
  const videos=useMemo(()=>assets.filter(asset=>asset.media_type==="video"),[assets]),selected=videos.find(asset=>asset.id===draft.videoAssetId);
  /* An installed VACE continuation reads 16 FPS only, and a trim is how a clip gets there. */
  const to16=engine==="vace"&&requirements.forwardExtension.workflow.state==="ready";
  const issues=videoEditDraftIssues(draft,assets,plan,extensionWorkerId,maxGenerationFrames,engine),canSubmit=canEdit&&!locked&&!inspecting&&issues.length===0;
  const load=useCallback(async()=>{const epoch=++assetEpoch.current;setAssetCursor(null);setAssetPageError("");const page=await call<AssetPage>(workspacePath(workspace.id,`assets?projectId=${encodeURIComponent(project.id)}&kind=video`));if(epoch!==assetEpoch.current)return;setAssets(old=>[...page.items,...old.filter(a=>a.project_id===project.id&&!page.items.some(next=>next.id===a.id))]);setAssetCursor(page.nextCursor);setDraft(old=>old.videoAssetId||initialAssetId?old:{...old,videoAssetId:page.items[0]?.id??""});},[call,workspace.id,project.id,initialAssetId]);
  useEffect(()=>{let current=true;void load().catch(e=>{if(current)setError((e as Error).message);});return()=>{current=false;assetEpoch.current++;selectionEpoch.current++;};},[load]);
  async function moreAssets(){if(!assetCursor||loadingAssetsRef.current)return;const epoch=assetEpoch.current;loadingAssetsRef.current=true;setLoadingAssets(true);setAssetPageError("");try{const page=await call<AssetPage>(workspacePath(workspace.id,`assets?projectId=${encodeURIComponent(project.id)}&kind=video&cursor=${encodeURIComponent(assetCursor)}`));if(epoch===assetEpoch.current){setAssets(old=>mergeAssets(old,page.items));setAssetCursor(page.nextCursor);}}catch{if(epoch===assetEpoch.current)setAssetPageError("Could not load more files. Try again.");}finally{loadingAssetsRef.current=false;setLoadingAssets(false);}}
  useEffect(()=>{
    if(!initialAssetId||initialAssetApplied.current===initialAssetId||!historyLoaded||locked)return;
    const controller=new AbortController();
    void call<Asset>(workspacePath(workspace.id,`assets/${encodeURIComponent(initialAssetId)}`),"GET",undefined,{signal:controller.signal}).then(asset=>{
      if(controller.signal.aborted)return;
      if(asset.project_id!==project.id||asset.media_type!=="video"||!asset.content_type.startsWith("video/"))throw new Error("Choose a video from this project.");
      initialAssetApplied.current=initialAssetId;
      setAssets(old=>old.some(item=>item.id===asset.id)?old:[asset,...old]);
      setJob(null);setError("");
      setDraft(old=>old.videoAssetId===asset.id?old:{...defaultVideoEditDraft,videoAssetId:asset.id});
    }).catch(error=>{if(!controller.signal.aborted)setError((error as Error).message);});
    return()=>controller.abort();
  },[initialAssetId,historyLoaded,locked,workspace.id,project.id,call]);
  useEffect(()=>{let current=true;const saved=typeof sessionStorage==="undefined"?null:readPendingVideoEdit(sessionStorage,storageKey);if(saved)setDraft(saved.draft);void (async()=>{const jobs=await call<VideoEditJob[]>(workspacePath(workspace.id,`video-extensions?projectId=${project.id}`));if(!current)return;setHistory(jobs);let restored=jobs.find(item=>videoEditActive(item.state));if(saved){const found=await call<VideoEditJob[]>(workspacePath(workspace.id,`video-extensions?projectId=${project.id}&requestKey=${encodeURIComponent(saved.key)}`));if(!current)return;if(found[0]){restored=found[0];sessionStorage.removeItem(storageKey);setPending(null);}}if(restored){setJob(restored);setDraft(saved?.draft??draftFromVideoEditJob(restored));}setHistoryLoaded(true);})().catch(e=>{if(current)setError((e as Error).message);});return()=>{current=false;};},[storageKey,call,workspace.id,project.id]);
  useEffect(()=>{
    const sourceId=draft.videoAssetId;
    if(!sourceId){setPlan(null);setInspecting(false);return;}
    const controller=new AbortController(),{signal}=controller;
    setInspecting(true);setPlan(null);
    void (async()=>{
      let next:VideoEditPlan;
      try{
        next=await call<VideoEditPlan>(workspacePath(workspace.id,"video-extension-plans"),"POST",planRequest(project.id,sourceId,0,1),{signal});
      }catch(error){
        if(signal.aborted||!canEdit||!(error instanceof ApiError)||error.status!==422)throw error;
        const ready=await call<Asset>(workspacePath(workspace.id,"video-sources/prepare"),"POST",{projectId:project.id,assetId:sourceId},{signal});
        if(signal.aborted)return;
        if(ready.id===sourceId)throw error;
        setAssets(old=>mergeAssets([ready],old));
        setDraft(old=>old.videoAssetId===sourceId?{...old,videoAssetId:ready.id,startFrame:"0",endFrameExclusive:""}:old);
        return;
      }
      const asset=await call<Asset>(workspacePath(workspace.id,`assets/${sourceId}`),"GET",undefined,{signal});
      if(signal.aborted)return;
      if(asset.project_id!==project.id)throw new Error("Choose a video from this project.");
      setAssets(old=>old.some(item=>item.id===asset.id)?old:[asset,...old]);
      setPlan(next);
      setDraft(old=>old.videoAssetId===sourceId&&!old.endFrameExclusive?{...old,endFrameExclusive:String(next.source.frameCount)}:old);
    })().catch(error=>{if(!signal.aborted)setError((error as Error).message);}).finally(()=>{if(!signal.aborted)setInspecting(false);});
    return()=>controller.abort();
  },[draft.videoAssetId,workspace.id,project.id,call,canEdit]);
  useEffect(()=>{if(!job||!videoEditActive(job.state))return;let current=true,timer:ReturnType<typeof setTimeout>;const poll=async()=>{try{const next=await call<VideoEditJob>(workspacePath(workspace.id,`video-extensions/${job.id}`));if(!current)return;setJob(next);setHistory(old=>[next,...old.filter(item=>item.id!==next.id)]);if(videoEditActive(next.state))timer=setTimeout(poll,1500);else if(next.state==="succeeded"){await load();onChanged();}}catch(e){if(current)setError((e as Error).message);}};timer=setTimeout(poll,700);return()=>{current=false;clearTimeout(timer);};},[job?.id,job?.state,workspace.id,call,load,onChanged,refreshJob]);
  const update=(key:"startFrame"|"endFrameExclusive",value:string)=>{if(locked)return;setDraft(old=>({...old,[key]:value}));setError("");};
  const updateAudio=(preserve:boolean)=>{if(locked)return;setDraft(old=>({...old,audioPolicy:preserve?"preserve":"mute"}));setError("");};
  const choose=(videoAssetId:string)=>{if(locked)return;selectionEpoch.current++;setDraft({...defaultVideoEditDraft,videoAssetId});setJob(null);setError("");};
  // Video tiles put their asset id on the drag under their own type; the drop target reads plain text, so add it.
  const shareAssetDrag=(event:DragEvent)=>{const id=event.dataTransfer.getData(assetDrag);if(id)event.dataTransfer.setData("text/plain",id);};
  const pickVideo=async(id:string)=>{if(!id||videos.some(asset=>asset.id===id)){choose(id);return;}const request=++selectionEpoch.current;try{const asset=await call<Asset>(workspacePath(workspace.id,`assets/${encodeURIComponent(id)}`));if(request!==selectionEpoch.current)return;if(asset.project_id!==project.id||asset.media_type!=="video"||!asset.content_type.startsWith("video/"))throw new Error("Choose a video from this project.");setAssets(old=>mergeAssets([asset],old));choose(id);}catch(e){if(request===selectionEpoch.current)setError((e as Error).message);}};
  /* A file from this device goes into the project at once, like on every other screen, and becomes the source. */
  async function uploadVideo(file:File){if(locked||uploading)return;setUploading(true);setError("");try{const asset=await uploadAsset(call,workspace.id,project.id,file);setAssets(current=>[asset,...current.filter(item=>item.id!==asset.id)]);choose(asset.id);}catch(e){setError((e as Error).message);}finally{setUploading(false);}}
  async function submit(){if(busy||(!pending&&!canSubmit))return;setBusy(true);setError("");try{let frozen=pending;if(!frozen){const key=crypto.randomUUID();frozen={key,draft,body:buildVideoEditRequest(draft,assets,plan,project.id,key,extensionWorkerId,maxGenerationFrames,engine,!to16)};sessionStorage.setItem(storageKey,JSON.stringify(frozen));setPending(frozen);}const created=await call<VideoEditJob>(workspacePath(workspace.id,"video-extensions"),"POST",frozen.body);setJob(created);setHistory(old=>[created,...old.filter(item=>item.id!==created.id)]);clearPending();}catch(e){if(e instanceof ApiError&&e.status>=400&&e.status<500&&e.status!==408&&e.status!==409&&e.status!==429)clearPending();setError((e as Error).message);}finally{setBusy(false);}}
  async function action(kind:"cancel"|"retry-stitch"){if(!job)return;setBusy(true);setError("");try{const result=await call<{state:string}>(workspacePath(workspace.id,`video-extensions/${job.id}/${kind}`),"POST");setJob({...job,state:result.state});}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  const previewFrames=Number(draft.endFrameExclusive)-Number(draft.startFrame),duration=previewSeconds(previewFrames,plan?.source.frameRate??{numerator:16,denominator:1});
  return <><WorkflowDescription title="Trim Video"><Meta parts={["Cuts an exact range of decoded frames",to16?undefined:"The result keeps the frame rate of your clip","Audio is muted or preserved from the source",requirements.trim.versions?.ffmpeg?.split(/\s+/).slice(0,3).join(" ")]}/></WorkflowDescription><div className="cf-production cf-video-edit">
    <Panel footer={<><GenerateButton busy={busy||inspecting} aria-disabled={!canSubmit&&!pending} onClick={()=>void submit()} label={inspecting?"Inspecting":busy?"Starting":pending?"Retry same request":extending?"Extend video":"Trim video"}/>{issues[0]&&<Meta>{issues[0]}</Meta>}</>}>
      <PanelSection label="Source"><div className="cf-form" onDragStart={shareAssetDrag}><TeamMediaInput projectId={project.id} onLoadMore={assetCursor?()=>void moreAssets():undefined} loadingMore={loadingAssets} loadMoreError={assetPageError} label="Source video" type="video" file={null} selected={selected} options={videos} uploading={uploading?"Uploading…":undefined} openSignal={pickerSignal} disabled={locked} canUpload={canEdit} workspace={workspace.id} onFile={file=>{if(file)void uploadVideo(file);}} onSelect={pickVideo} onUpload={()=>undefined}/>{!locked&&videos.length>1&&<AssetQuickPick workspace={workspace.id} assets={videos} selectedId={draft.videoAssetId} label="Recent project videos" onSelect={choose}/>}</div></PanelSection>
      {plan&&<PanelSection label="Range"><Meta parts={[`${previewFrames} frames`,`${duration.toFixed(3)}s`,`${plan.source.width} × ${plan.source.height}`]}/>{canEdit&&selected&&!locked&&<Button variant="secondary" onClick={()=>setCropOpen(true)}>Crop video</Button>}{plan.source.hasAudio&&<ToggleRow label="Keep original audio" hint={engine==="h3"?"The new part continues this sound":"Retained source audio; any generated continuation stays silent"} disabled={locked} checked={draft.audioPolicy==="preserve"} onChange={updateAudio}/>}</PanelSection>}
      <ForwardExtensionFields engine={engine} maxGenerationFrames={maxGenerationFrames} draft={draft} ready={!!extensionWorkerId} disabled={locked} onChange={next=>{if(!locked){setDraft(next);setError("");}}}/>
    </Panel>
    <ProductionContent><ToolHero kind="trim" compact={!!draft.videoAssetId}/><Block label="Trim result">{job?.state==="succeeded"&&<Meta>{`This clip has ${Math.round(job.plan.output.frameRate.numerator/job.plan.output.frameRate.denominator*100)/100} frames a second.`}</Meta>}{history.length>0&&<TeamChoice label="Recent video edits" display={job?new Date(job.created_at).toLocaleString():"Choose a previous edit"} value={job?.id??""} disabled={locked} options={history.map(item=>({value:item.id,label:new Date(item.created_at).toLocaleString(),note:item.state.replaceAll("_"," ")}))} onChange={id=>{const selected=history.find(item=>item.id===id);if(selected){setJob(selected);setDraft(draftFromVideoEditJob(selected));}}}/>} {pending&&!busy&&<Meta>The start was not confirmed. Try again sends the same request; it never renders twice.</Meta>}{error&&<Notice priority={60} title="Video edit needs attention" actions={<>{job&&videoEditActive(job.state)?<Button variant="secondary" onClick={()=>{setError("");setRefreshJob(old=>old+1);}}>Refresh job</Button>:pending?<Button variant="secondary" disabled={busy} onClick={()=>void submit()}>Try again</Button>:<Button variant="secondary" onClick={()=>setError("")}>Dismiss</Button>}</>}>{error}</Notice>}{job?<>{job.state==="succeeded"&&job.output_asset_id?<MediaCard media={<video controls preload="metadata" src={assetUrl(workspace.id,job.output_asset_id)}/>} title={job.plan.operation==="forward_extend"?"Extended video":"Trimmed video"} meta={<StatusText tone="ok">Succeeded</StatusText>} actions={<><LinkButton variant="secondary" href={assetUrl(workspace.id,job.output_asset_id,true)}>Download</LinkButton><Button variant="secondary" title="Back to the timeline with the same range. The trimmed video stays in your Library." onClick={()=>{setJob(null);setError("");}}>Undo trim</Button></>}/>:<ResultSlot status={<StatusText tone={tone(job.state)}>{job.state.replaceAll("_"," ")}</StatusText>}>{job.error??"The server owns this video job; leaving this page will not cancel it."}</ResultSlot>}{(videoEditActive(job.state)||job.state==="stitch_failed")&&<Toolbar>{videoEditActive(job.state)&&(workspace.role==="admin"||job.created_by===userId)&&<Button variant="secondary" disabled={busy||job.state==="cancel_requested"} onClick={()=>void action("cancel")}>Cancel</Button>}{job.state==="stitch_failed"&&<Button data-once variant="secondary" disabled={busy} onClick={()=>void action("retry-stitch")}>Retry assembly</Button>}</Toolbar>}</>:selected&&plan?<TrimTimeline src={assetUrl(workspace.id,selected.id)} frames={plan.source.frameCount} start={Number(draft.startFrame)||0} end={Number(draft.endFrameExclusive)||plan.source.frameCount} onChange={(s,e)=>{update("startFrame",String(s));update("endFrameExclusive",String(e));}}/>:selected?<MediaCard media={<video controls preload="metadata" src={assetUrl(workspace.id,selected.id)}/>} title={selected.name} meta={<StatusText tone="idle">Checking the clip…</StatusText>}/>:<EmptyState icon={<Scissors size={18}/>} title="No video chosen" text="Choose a video from your project. The trimmed result is saved as a new video." action={videos.length?<Button variant="secondary" onClick={()=>setPickerSignal(s=>s+1)}>Choose video</Button>:<LinkButton variant="secondary" href="#library">Add a video in Library</LinkButton>}/>}</Block></ProductionContent>
  </div>{cropOpen&&selected&&plan&&<VideoCropDialog key={selected.id} workspace={workspace} project={project} asset={selected} width={plan.source.width} height={plan.source.height} call={call} onClose={()=>setCropOpen(false)} onCropped={asset=>{setAssets(old=>mergeAssets([asset],old));choose(asset.id);onChanged();}}/>}</>;
}

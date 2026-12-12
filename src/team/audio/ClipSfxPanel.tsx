import {useEffect,useRef,useState,type ReactNode} from "react";
import {Block,Button,Collapsible,GenerateButton,LinkButton,MediaCard,Meta,Notice,Panel,PanelSection,Params,PromptField,ResultSlot,SegmentedTabs,StatusText,TextField,Toolbar,useToast} from "../../ds";
import {routeTask} from "../../capabilities/tasks";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {ApiError,assetUrl,postRun,workspacePath,type Asset,type Call,type Project,type Run,type Worker,type Workspace} from "../api";
import {activeRun} from "../state";
import {TeamMediaInput} from "../TeamMediaInput";
import {TrimToFit} from "../TrimToFit";
import {ProductionContent} from "../ProductionWorkspace";
import {ToolHero} from "../heroes";
import {ExampleTiles} from "../ExampleTiles";
import {audioOperationActive,type AudioOperation} from "./state";

type OutputMode="attach"|"audio";

const clampInt=(raw:string,min:number,max:number,fallback:number)=>{
  const n=Math.round(Number(raw));
  return Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;
};
const clampNum=(raw:string,min:number,max:number,fallback:number)=>{
  const n=Number(raw);
  return Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;
};

export function resolveClipSfxTarget(catalogue:CapabilityManifestV2[],workers:Worker[]):{pack:CapabilityManifestV2;worker:Worker}|null{
  if(!Array.isArray(catalogue)||!Array.isArray(workers))return null;
  const enabled=workers.filter(w=>w.enabled&&w.inventory?.online);
  const ready=catalogue.filter(m=>{
    const local=m.routes.find(r=>r.id==="local"&&r.execution==="local_comfy"&&r.implementation==="implemented");
    if(!local)return false;
    return enabled.some(w=>{
      const inv=w.inventory;
      if(!inv||inv.objectInfoChecked===false)return false;
      return local.requirements.every(req=>req.kind==="node"?inv.nodes.includes(req.name):req.kind==="model"?inv.models.includes(`${req.location}/${req.name}`):false);
    });
  });
  const routed=routeTask("audio.clip-sfx",ready,["source_video"]);
  if(!routed)return null;
  const local=routed.pack.routes.find(r=>r.id==="local");
  const worker=enabled.find(w=>{
    const inv=w.inventory;
    if(!inv||inv.objectInfoChecked===false||!local)return false;
    return local.requirements.every(req=>req.kind==="node"?inv.nodes.includes(req.name):req.kind==="model"?inv.models.includes(`${req.location}/${req.name}`):false);
  });
  return worker?{pack:routed.pack,worker}:null;
}

export function ClipSfxPanel({workspace,project,call,pack,worker,videos,assetCursor,loadingAssets,assetPageError,onMoreAssets,onAssetCreated,onChanged,modeSwitch}:{
  workspace:Workspace;
  project:Project;
  call:Call;
  pack:CapabilityManifestV2;
  worker:Worker;
  videos:Asset[];
  assetCursor:string|null;
  loadingAssets:boolean;
  assetPageError:string;
  onMoreAssets:()=>void;
  onAssetCreated:(asset:Asset)=>void;
  onChanged:()=>void;
  modeSwitch?:ReactNode;
}){
  const toast=useToast();
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);

  const [videoAssetId,setVideoAssetId]=useState("");
  const [prompt,setPrompt]=useState("");
  const [outputMode,setOutputMode]=useState<OutputMode>("attach");
  const [steps,setSteps]=useState("25");
  const [guidance,setGuidance]=useState("4.5");
  const [sfxGainDb,setSfxGainDb]=useState("0");
  const [seed,setSeed]=useState("42");

  const [uploading,setUploading]=useState(false);
  const [trimming,setTrimming]=useState(false);
  const [working,setWorking]=useState(false);
  const [stageText,setStageText]=useState("");
  const [error,setError]=useState("");
  const [sfxAsset,setSfxAsset]=useState<Asset|null>(null);
  const [resultAsset,setResultAsset]=useState<Asset|null>(null);
  const [sendingFilm,setSendingFilm]=useState(false);
  const [filmError,setFilmError]=useState("");

  const selectedVideo=videos.find(a=>a.id===videoAssetId);
  const canEdit=workspace.role!=="viewer";
  const canSubmit=canEdit&&!working&&!uploading&&!!selectedVideo?.sha256;

  async function uploadVideo(file:File){
    if(!file.type.startsWith("video/")){setError("Choose a video.");return;}
    setUploading(true);setError("");
    try{
      const form=new FormData();
      form.append("file",file);
      const asset=await call<Asset>(workspacePath(workspace.id,`assets?projectId=${project.id}`),"POST",form);
      if(!alive.current)return;
      if(asset.media_type!=="video")throw new Error("Choose a video.");
      onAssetCreated(asset);
      setVideoAssetId(asset.id);
      onChanged();
    }catch(e){if(alive.current)setError((e as Error).message);}
    finally{if(alive.current)setUploading(false);}
  }

  async function runAudioMix(video:Asset,audio:Asset,gainDb:number):Promise<Asset>{
    const startMix=async(operation:"mix"|"replace")=>{
      const body:Record<string,unknown>={
        projectId:project.id,
        idempotencyKey:crypto.randomUUID(),
        operation,
        videoAssetId:video.id,
        expectedVideoSha256:video.sha256,
        videoStreamIndex:0,
        audioAssetId:audio.id,
        expectedAudioSha256:audio.sha256,
        audioStreamIndex:0,
        offsetSeconds:0,
        audioStartSeconds:0,
        audioGainDb:gainDb,
        shortAudio:"pad_silence",
        longAudio:"trim",
        loudness:{mode:"measure_only"},
        ...(operation==="mix"?{sourceAudioStreamIndex:0,sourceGainDb:0}:{}),
      };
      let op=await call<AudioOperation>(workspacePath(workspace.id,"audio-operations"),"POST",body);
      const until=Date.now()+5*60_000;
      while(audioOperationActive(op.state)&&Date.now()<until&&alive.current){
        await new Promise(resolve=>setTimeout(resolve,1000));
        op=await call<AudioOperation>(workspacePath(workspace.id,`audio-operations/${op.id}`));
      }
      if(!alive.current)throw new Error("Cancelled.");
      if(op.state!=="succeeded")throw new Error(op.error??"Could not mix SFX onto the clip.");
      return await call<Asset>(workspacePath(workspace.id,`assets/${encodeURIComponent(op.output_asset_id)}`));
    };
    try{
      return await startMix("mix");
    }catch(e){
      const msg=(e as Error).message??"";
      if(/no audio|source audio|audio stream/i.test(msg))return await startMix("replace");
      throw e;
    }
  }

  async function submit(){
    if(!canSubmit||!selectedVideo)return;
    setWorking(true);setError("");setFilmError("");setResultAsset(null);setSfxAsset(null);
    setStageText("Generating synchronized sound effects…");
    try{
      let run=await postRun(call,workspace.id,{
        projectId:project.id,
        workerId:worker.id,
        idempotencyKey:crypto.randomUUID(),
        capabilityId:pack.id,
        version:pack.version,
        routeId:"local",
        inputs:{source_video:selectedVideo.id},
        controls:{
          prompt:prompt.trim(),
          steps:clampInt(steps,10,50,25),
          guidance_scale:clampNum(guidance,1,10,4.5),
          seed:clampInt(seed,0,2147483647,42),
        },
        audioPolicy:"mute",
      });
      const until=Date.now()+10*60_000;
      while(activeRun(run.state)&&Date.now()<until&&alive.current){
        await new Promise(resolve=>setTimeout(resolve,1500));
        run=await call<Run>(workspacePath(workspace.id,`runs/${run.id}`));
      }
      if(!alive.current)return;
      if(activeRun(run.state))throw new Error("SFX generation is still running on the worker.");
      if(run.state!=="succeeded"||!run.output_ids[0])throw new Error(run.error??"SFX generation did not finish.");
      const generatedAudio=await call<Asset>(workspacePath(workspace.id,`assets/${encodeURIComponent(run.output_ids[0])}`));
      if(!alive.current)return;
      onAssetCreated(generatedAudio);
      setSfxAsset(generatedAudio);
      if(outputMode==="attach"){
        setStageText("Mixing SFX onto the clip…");
        const mixed=await runAudioMix(selectedVideo,generatedAudio,clampNum(sfxGainDb,-60,24,0));
        if(!alive.current)return;
        onAssetCreated(mixed);
        setResultAsset(mixed);
      }else{
        setResultAsset(generatedAudio);
      }
      onChanged();
    }catch(e){
      if(alive.current)setError(e instanceof ApiError?e.message:(e as Error).message);
    }finally{
      if(alive.current){setWorking(false);setStageText("");}
    }
  }

  async function sendToFilmStudio(){
    if(!sfxAsset||sendingFilm)return;
    setSendingFilm(true);setFilmError("");
    try{
      const reply=await call<{sound:string|null;start:number;seconds:number;lane:number}>(
        workspacePath(workspace.id,`h3-editor/project/cf-${encodeURIComponent(project.id)}/import-sound`),
        "POST",
        {
          assetId:sfxAsset.id,
          projectId:project.id,
          name:`SFX: ${selectedVideo?.name??"Clip"}`.slice(0,80),
          gain:1,
        },
      );
      if(!alive.current)return;
      toast(`Added SFX to Film Studio (sound lane ${reply.lane+1}).`);
    }catch(e){
      if(alive.current)setFilmError((e as Error).message);
    }finally{
      if(alive.current)setSendingFilm(false);
    }
  }

  return <div className="cf-production">
    <Panel footer={<><GenerateButton busy={working} aria-disabled={!canSubmit} onClick={()=>void submit()} label={working?"Generating":"Generate SFX"}/><Meta>{selectedVideo?"Made on this computer, matched to the clip":"Choose a project video first."}</Meta></>}>
      {modeSwitch}
      <PanelSection label="Clip">
        <TeamMediaInput
          projectId={project.id}
          onLoadMore={assetCursor?onMoreAssets:undefined}
          loadingMore={loadingAssets}
          loadMoreError={assetPageError}
          workspace={workspace.id}
          label="Source clip"
          type="video"
          representation="video"
          accept="video/mp4,video/webm,video/quicktime"
          hint="Drop a video here"
          file={null}
          selected={selectedVideo}
          options={videos}
          uploading={uploading?"Uploading…":undefined}
          disabled={working||uploading}
          canUpload={canEdit}
          onFile={file=>{if(file)void uploadVideo(file);else setVideoAssetId("");}}
          onSelect={id=>{setVideoAssetId(id);setError("");}}
          onUpload={()=>{}}
          onTrim={selectedVideo?()=>setTrimming(true):undefined}
        />
        {selectedVideo&&<TrimToFit workspace={workspace} project={project} call={call} assetId={selectedVideo.id} open={trimming} onClose={()=>setTrimming(false)} onTrimmed={id=>{setUploading(true);void call<Asset>(workspacePath(workspace.id,`assets/${encodeURIComponent(id)}`)).then(asset=>{onAssetCreated(asset);setVideoAssetId(asset.id);onChanged();}).catch(e=>setError((e as Error).message)).finally(()=>setUploading(false));}}/>}
      </PanelSection>
      <PanelSection label="Sound effects">
        <PromptField compact label="Description (optional)" placeholder="Describe sounds, or leave blank to follow the clip" value={prompt} onChange={setPrompt} disabled={working}/>
      </PanelSection>
      <PanelSection label="Output">
        <SegmentedTabs quiet label="Output mode" value={outputMode} onChange={v=>setOutputMode(v as OutputMode)} items={[{id:"attach",label:"Add to clip",disabled:working},{id:"audio",label:"SFX track only",disabled:working}]}/>
      </PanelSection>
      <Collapsible title="Advanced settings">
        <Params>
          <TextField type="number" min="10" max="50" step="1" label="Steps" value={steps} onChange={setSteps}/>
          <TextField type="number" min="1" max="10" step="0.5" label="Guidance" value={guidance} onChange={setGuidance}/>
          {outputMode==="attach"&&<TextField type="number" min="-60" max="24" step="0.1" label="SFX gain (dB)" value={sfxGainDb} onChange={setSfxGainDb}/>}
          <TextField type="number" min="0" max="2147483647" step="1" label="Seed" value={seed} onChange={setSeed}/>
        </Params>
      </Collapsible>
    </Panel>
    <ProductionContent>
      <ToolHero kind="sfx"/>
      {(error||filmError||working||resultAsset)&&<Block label="SFX result">
        {error&&<Notice priority={60} title="Clip SFX did not finish" actions={<Button variant="secondary" disabled={!canSubmit} onClick={()=>void submit()}>Try again</Button>} details={error}>Check the clip or worker and try again.</Notice>}
        {filmError&&<Notice priority={50} title="Could not send SFX to Film Studio" actions={<Button variant="secondary" disabled={sendingFilm||!sfxAsset} onClick={()=>void sendToFilmStudio()}>Try again</Button>} details={filmError}>Open Film Studio on this workspace first if no worker is running it.</Notice>}
        {working&&!resultAsset&&<ResultSlot status={<StatusText tone="active">Generating</StatusText>}>{stageText||"Generating synchronized sound effects…"}</ResultSlot>}
        {resultAsset&&<MediaCard
          media={resultAsset.media_type==="audio"?<audio controls preload="metadata" src={assetUrl(workspace.id,resultAsset.id)}/>:<video controls preload="metadata" src={assetUrl(workspace.id,resultAsset.id)}/>}
          title={resultAsset.media_type==="audio"?"Generated SFX track":"Clip with SFX"}
          meta={<StatusText tone="ok">Succeeded</StatusText>}
          actions={<Toolbar>
            {sfxAsset&&<Button variant="secondary" disabled={sendingFilm} onClick={()=>void sendToFilmStudio()}>{sendingFilm?"Sending…":"Send to Film Studio"}</Button>}
            <LinkButton variant="secondary" href={assetUrl(workspace.id,resultAsset.id,true)}>Download</LinkButton>
          </Toolbar>}
        />}
      </Block>}
      <ExampleTiles kind="video"/>
    </ProductionContent>
  </div>;
}

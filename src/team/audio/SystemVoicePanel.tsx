import {useEffect,useRef,useState} from "react";
import {Button,LinkButton,Meta,PanelSection,PromptField,SegmentedTabs,ShimmerText,Toolbar} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {ToolInstallSlot} from "../ToolInstall";
import {installTarget,missingFiles} from "../tool-gap";
import {useActionProblem,useLatest} from "../action-problem";
import {ApiError,assetUrl,workspacePath,type Asset,type Call,type Project,type Run,type Worker,type Workspace} from "../api";
import {activeRun,workerReadiness} from "../state";
import {SPEECH_WORKFLOW,speechRunRequest} from "./speech-run";
import {TeamChoice} from "../TeamChoice";
import {SpeechAudioPlayer} from "./SpeechAudioPlayer";
type Intent={requestId:string;text:string;voice:string;delivery:"natural"|"calm"|"brisk"};
type Voice={name:string;culture:string};
/** The neural voice: a ComfyUI run of Chatterbox (local model, default voice, no cloning). */
const CHATTERBOX="chatterbox:default";
const EXPRESSIVENESS:Record<Intent["delivery"],number>={calm:0.35,natural:0.5,brisk:0.8};
/** The run ended without speech (failed or cancelled); the frozen request is done and a new one may start. */
class FinishedWithoutSpeech extends Error {}
/** "Make it talk": the words are typed right on the page (user 2026-12-27: it opened a page with no text field). */
export function SystemVoicePanel({workspace,project,userId,call,onSaved}:{workspace:Workspace;project:Project;userId:string;call:Call;onSaved:(id:string)=>void}){
  const key=`comfyfield:system-voice:v1:${userId}:${workspace.id}:${project.id}`,alive=useRef(true);
  const [tool,setTool]=useState<{manifest?:CapabilityManifestV2;workers:Worker[]}>(),[installed,setInstalled]=useState(0),[voices,setVoices]=useState<Voice[]>([]),[loading,setLoading]=useState(false),[voice,setVoice]=useState(""),[text,setText]=useState(""),[delivery,setDelivery]=useState<Intent["delivery"]>("natural"),[pending,setPending]=useState<Intent|null>(null),[asset,setAsset]=useState<Asset|null>(null),[busy,setBusy]=useState(false);
  const {problem,fail,clear,card}=useActionProblem(),[reread,setReread]=useState(0),generateAgain=useLatest(generate);
  const locked=busy||!!pending,canEdit=workspace.role!=="viewer";
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{let current=true;const abort=new AbortController();setLoading(true);void call<{voices:Voice[]}>(workspacePath(workspace.id,`projects/${project.id}/system-voice`),"GET",undefined,{signal:abort.signal}).then(v=>{if(current){setVoices(v.voices);setVoice(old=>old||CHATTERBOX);}}).catch(e=>{if(current)fail("The voices were not loaded",(e as Error).message,()=>{clear();setReread(v=>v+1);});}).finally(()=>{if(current)setLoading(false);});return()=>{current=false;abort.abort();};},[workspace.id,project.id,call,reread]);
  /* What the neural voice needs on this computer. Unknown stays quiet: Generate then says what is wrong. */
  useEffect(()=>{let current=true;void Promise.all([call<CapabilityManifestV2[]>(workspacePath(workspace.id,"catalogue")),call<Worker[]>(workspacePath(workspace.id,"workers"))]).then(([catalogue,workers])=>{if(current)setTool({manifest:catalogue.find(m=>m.id===SPEECH_WORKFLOW.id),workers});}).catch(()=>{});return()=>{current=false;};},[workspace.id,call,installed]);
  /* A take that was asked for and not confirmed comes back with its words. */
  useEffect(()=>{try{const saved=JSON.parse(sessionStorage.getItem(key)??"null") as Intent|null;if(saved&&typeof saved.requestId==="string"&&typeof saved.text==="string"&&saved.text.trim()&&saved.text.length<=400&&typeof saved.voice==="string"&&["natural","calm","brisk"].includes(saved.delivery)){setPending(saved);setText(saved.text);setVoice(saved.voice);setDelivery(saved.delivery);}}catch{fail("This browser did not keep your text","Keep this window open while the voice is made.");}},[key]);
  /** Queues the Chatterbox run under a key derived from the request, so a retry never speaks twice, and waits for its audio. */
  async function speakWithChatterbox(intent:Intent):Promise<Asset>{
    const worker=(await call<Worker[]>(workspacePath(workspace.id,"workers"))).find(w=>w.enabled);
    if(!worker)throw new Error("Set up CreativeField first, then this voice works.");
    let run:Run;
    try{run=await call<Run>(workspacePath(workspace.id,"runs"),"POST",speechRunRequest({requestId:intent.requestId,text:intent.text,exaggeration:EXPRESSIVENESS[intent.delivery]},project.id,worker.id));}
    // The same request key answers with a conflict once its run has ended; that request is done.
    catch(e){if(e instanceof ApiError&&e.status===409)throw new FinishedWithoutSpeech(`${e.message} Generate again to start a new take.`);throw e;}
    const until=Date.now()+10*60_000;
    while(activeRun(run.state)&&Date.now()<until&&alive.current){await new Promise(resolve=>setTimeout(resolve,2000));run=await call<Run>(workspacePath(workspace.id,`runs/${run.id}`));}
    if(activeRun(run.state))throw new Error("Speech is still being generated. Confirm the same request again in a moment.");
    if(run.state!=="succeeded"||!run.output_ids[0])throw new FinishedWithoutSpeech(`${run.error??"Speech generation did not finish."} Generate again to start a new take.`);
    return await call<Asset>(workspacePath(workspace.id,`assets/${run.output_ids[0]}`));
  }
  async function generate(){if(busy||!canEdit)return;clear();if(!pending&&(!text.trim()||!voice)){fail("Nothing to say yet",text.trim()?"Choose a voice first.":"Write the text to speak first.");return;}setBusy(true);try{const intent=pending??{requestId:crypto.randomUUID(),text:text.trim(),voice,delivery};sessionStorage.setItem(key,JSON.stringify(intent));setPending(intent);const result=intent.voice===CHATTERBOX?await speakWithChatterbox(intent):await call<Asset>(workspacePath(workspace.id,`projects/${project.id}/system-voice`),"POST",intent,{timeoutMs:60000});if(!alive.current)return;if(result.project_id!==project.id||result.media_type!=="audio")throw Error("The generated voice does not match this project.");sessionStorage.removeItem(key);setPending(null);setAsset(result);onSaved(result.id);}catch(e){if(alive.current){fail("The voice was not made",(e as Error).message,()=>void generateAgain());if(e instanceof FinishedWithoutSpeech||e instanceof ApiError&&e.status>=400&&e.status<500&&![408,409,429].includes(e.status)){setPending(null);try{sessionStorage.removeItem(key);}catch{}}}}finally{if(alive.current)setBusy(false);}}
  const neural=voice===CHATTERBOX,worker=tool&&(installTarget(tool.workers)??tool.workers.find(w=>w.enabled));
  const readiness=tool?.manifest&&worker?workerReadiness(tool.manifest,worker):undefined;
  /* The same Install as every other tool; without a ComfyUI the panel's own Set up button is the way on. */
  const needsInstall=neural&&workspace.role==="admin"&&!!tool&&!!installTarget(tool.workers)&&missingFiles(readiness),needsSetup=neural&&!!tool&&!worker;
  return <PanelSection label="Type the words"><div className="cf-form">
    {!asset?<><PromptField compact label="Text to speak" placeholder="Write a short line" value={text} onChange={v=>setText(v.slice(0,400))} disabled={locked||!canEdit}/><TeamChoice label="Voice" display={neural?"Chatterbox · natural":voice||"Choose a voice"} value={voice} disabled={locked||loading} options={[{value:CHATTERBOX,label:"Chatterbox · natural",note:"Local model in ComfyUI"},...voices.map(v=>({value:v.name,label:v.name,note:v.culture}))]} onChange={setVoice}/><SegmentedTabs quiet label="Delivery" value={delivery} onChange={v=>setDelivery(v as Intent["delivery"])} items={[{id:"natural",label:"Natural",disabled:locked},{id:"calm",label:"Calm",disabled:locked},{id:"brisk",label:"Brisk",disabled:locked}]}/>{loading&&<ShimmerText>Checking installed voices…</ShimmerText>}
      {needsInstall&&tool?.manifest?<ToolInstallSlot call={call} workspace={workspace} tool={tool.manifest} what="voice model" readiness={readiness} workers={tool.workers} onDone={()=>setInstalled(n=>n+1)} onLine={()=>{}}/>
        :needsSetup?<Meta>Set up CreativeField first, then this voice works.</Meta>
        :<Toolbar><Button variant="secondary" disabled={!canEdit||busy||!pending&&loading} onClick={()=>void generate()}>{busy?"Generating…":pending?"Confirm same request":"Generate voice"}</Button></Toolbar>}
      {neural&&<Meta>The very first voice also downloads the voice model once (about 3.2 GB).</Meta>}</>
    :<><SpeechAudioPlayer key={asset.id} workspace={workspace.id} asset={asset}/><Toolbar><LinkButton href={assetUrl(workspace.id,asset.id,true)}>Download audio</LinkButton><Button variant="secondary" onClick={()=>setAsset(null)}>New take</Button></Toolbar></>}
    {pending&&!problem&&!busy&&<Meta>Your text and voice are kept. Confirm to get this take without making it twice.</Meta>}{card()}
  </div></PanelSection>;
}

import {FieldNote} from '../ds/field-note';
import {ProblemCard} from '../ds/problem-card';
import {useActionProblem,useLatest} from './action-problem';
import {plainProblem} from './problems';
import {Info} from 'lucide-react';
import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {Button,Dialog,GenerateButton,IconButton,InlineSelect,LabeledRow,MediaPickerDialog,Meta,Panel,PromptField,UploadSlot} from '../ds';
import type {CapabilityManifestV2} from '../capabilities/types';
import {routeTask} from '../capabilities/tasks';
import {ApiError,assetUrl,composerAssets,mergeAssets,uploadAsset,workspacePath,type Asset,type AssetPage,type Call,type Project,type User,type Worker,type Workspace} from './api';
import {defaultDraft,h3GeneratedAudio,workerReadiness} from './state';
import {planKeyframeSegments,qualifyKeyframeTiming,keyframePositions,keyframeInsertPositions,insertKeyframe,moveKeyframeImage,fitKeyframesToModel,removeKeyframe,type Keyframe} from './keyframe-plan';
import {definitiveKeyframeRejection,keyframeSteps,uncertainKeyframeCreation} from './keyframe-submission';
import {keyframeModels,keyframePortraitOk,prepareKeyframeRender,KeyframeBoardError} from './keyframe-run';
import {StoryboardResults} from './StoryboardResults';
import {StoryboardLibrary} from './StoryboardLibrary';
import {type Assembly} from './storyboard-state';
import {ProductionContent} from './ProductionWorkspace';
import {ToolHero} from './heroes';
import {ExampleTiles} from './ExampleTiles';
import {KeyframeOptions,KeyframeSegment,KeyframeStrip,type KeyframeMediaDrop} from '../ds/KeyframeStrip';
import {acceptsMediaType,readExampleFile} from '../ds/example-media';
import {resolveImageReference} from '../image/image-reference';
import {insertReferenceMention} from './prompt-reference';
import {routerModelsFor,type RouterModel} from '../capabilities/router-models';
import {routerSegmentRuns,sendSegmentRuns,takenClips,type ClipSends} from './keyframe-router';
import {TeamChoice} from './TeamChoice';
import {modelChoice} from "./model-option";
import {modelName} from "../capabilities/model-names";
import {RunHere} from './RunHere';
import {ToolStepSlot} from './ToolStepSlot';
import type {Connection} from './navigation';

type Board={id:string;revision:number};
type Pending={board:Board;request:{revision:number;workerId:string;idempotencyKey:string;assembly:Assembly&{keyframeBoundaries:true}}};
type Draft={modelId:string;frames:Keyframe[];prompts:string[];fps?:number;orientation?:'landscape'|'portrait';turbo?:boolean;steps?:number;sound?:boolean};
const timeLabel=(frame:number,fps:number)=>`${Number((frame/fps).toFixed(2))}s`;
const imageTypes='image/png,image/jpeg,image/webp';
export {keyframeModels} from './keyframe-run';
export const draftFrameRate=(draft:Pick<Draft,'modelId'|'fps'>,catalogue:CapabilityManifestV2[],fallback:number)=>draft.fps??catalogue.find(m=>m.id===draft.modelId)?.timing?.fps??fallback;
function readDraft(key:string):Draft|null{try{const value=JSON.parse(localStorage.getItem(`${key}:draft`)??'null');return value&&typeof value.modelId==='string'&&Array.isArray(value.frames)&&value.frames.length>=2&&value.frames.length<=4&&value.frames.every((f:Keyframe)=>typeof f.assetId==='string'&&Number.isSafeInteger(f.frame)&&f.frame>=0)&&Array.isArray(value.prompts)&&value.prompts.length===value.frames.length-1&&value.prompts.every((p:unknown)=>typeof p==='string')?value:null;}catch{return null;}}

/** Keyframe editing uses the existing first/last ComfyUI graph and durable storyboard jobs. */
export function KeyframeStudio({workspace,project,user,catalogue,workers,call,authorized,canEdit,localEnabled,onChanged,incoming,connection,onComfyKey,setupStep,onModels}:{/** No ComfyUI is connected: the setup button stands where Animate does. */setupStep?:ReactNode;/** Opens Models, where a missing model is added. */onModels?:()=>void;/** From navigation: set on the website while nothing is connected. */connection?:Connection;onComfyKey?:()=>void;workspace:Workspace;project:Project;user:User;catalogue:CapabilityManifestV2[];workers:Worker[];call:Call;authorized:boolean;canEdit:boolean;localEnabled:boolean;onChanged:()=>void;/** A recreated example: its first and last picture become keyframes 1 and 2, its prompt the transition. */incoming?:{inputs:Record<string,string>;prompt:string}}){
 const models=useMemo(()=>keyframeModels(catalogue),[catalogue]);
 const storageKey=`keyframes:${user.id}:${workspace.id}:${project.id}`;
 const [initialDraft]=useState(()=>{
  const saved=readDraft(storageKey);
  if(!incoming?.inputs.start_image)return saved;
  return {...saved,modelId:saved?.modelId??'',frames:[{assetId:incoming.inputs.start_image,frame:0},{assetId:incoming.inputs.end_image??'',frame:32}],prompts:[incoming.prompt]};
 });
 const [modelId,setModelId]=useState(initialDraft?.modelId??''),[frames,setFrames]=useState<Keyframe[]>(initialDraft?.frames??[{assetId:'',frame:0},{assetId:'',frame:32}]),[prompts,setPrompts]=useState<string[]>(initialDraft?.prompts??['']),[assets,setAssets]=useState<Asset[]>([]),[picker,setPicker]=useState<number|null>(null),[busy,setBusy]=useState(''),[board,setBoard]=useState<Board|null>(()=>{try{return JSON.parse(localStorage.getItem(storageKey)??'null');}catch{return null;}}),[pending,setPending]=useState<Pending|null>(()=>{try{return JSON.parse(sessionStorage.getItem(`${storageKey}:pending`)??'null');}catch{return null;}}),[version,setVersion]=useState(0);
 const [creationUncertain,setCreationUncertain]=useState(false),gate=useRef(false);
 /* A picture or timing that was not taken is said under the keyframes; a render that did not start, above Animate. */
 const {problem:trouble,fail,clear,card}=useActionProblem(),[reread,setReread]=useState(0),generateAgain=useLatest(generate);
 const setError=(raw:string)=>raw?fail('The keyframe was not changed',raw,undefined,'frames'):clear();
 const selectionEpoch=useRef<Record<number,number>>({});
 const invalidateSelections=()=>{for(const index of Object.keys(selectionEpoch.current))selectionEpoch.current[Number(index)]++;};
 useEffect(()=>()=>invalidateSelections(),[workspace.id,project.id,modelId]);
 const [assetCursor,setAssetCursor]=useState<string|null>(null),[libraryError,setLibraryError]=useState('');
 const [rendering,setRendering]=useState(false);
 const [activeSegment,setActiveSegment]=useState(0);
 const segmentPrompt=useRef<HTMLTextAreaElement>(null);
 const [infoOpen,setInfoOpen]=useState(false);
 const [orientation,setOrientation]=useState<'landscape'|'portrait'>(initialDraft?.orientation==='portrait'?'portrait':'landscape'),[chosenSteps,setChosenSteps]=useState(initialDraft?.steps);
 const [sound,setSound]=useState(initialDraft?.sound!==false);
 const turbo=initialDraft?.turbo!==false;
 const model=models.find(m=>m.id===modelId)??routeTask('video.first-last',models.filter(m=>workers.some(w=>workerReadiness(m,w).state==='ready')))?.pack??routeTask('video.first-last',models)?.pack,fps=model?.timing?.fps??16;
 const stepOptions=keyframeSteps(model),steps=chosenSteps!==undefined&&stepOptions.includes(chosenSteps)?chosenSteps:model?Number(defaultDraft(model).controls.steps):undefined;
 const canChooseOrientation=keyframePortraitOk(model);
 const previousTiming=useRef<{id:string;fps:number}|null>(null);
 useEffect(()=>{if(!model||previousTiming.current?.id===model.id)return;const oldFps=previousTiming.current?.fps??(initialDraft?draftFrameRate(initialDraft,catalogue,fps):16);previousTiming.current={id:model.id,fps};try{setFrames(old=>fitKeyframesToModel(old,oldFps,model));}catch(e){setError((e as Error).message);}},[model?.id]);
 const readyWorker=model?workers.find(w=>workerReadiness(model,w).state==='ready'):undefined;
 useEffect(()=>{try{if(board)localStorage.setItem(storageKey,JSON.stringify(board));}catch{}},[storageKey,board]);
 useEffect(()=>{try{localStorage.setItem(`${storageKey}:draft`,JSON.stringify({modelId:model?.id??modelId,frames,prompts,fps,orientation,turbo,steps:chosenSteps,sound}));}catch{}},[storageKey,modelId,model?.id,fps,frames,prompts,orientation,turbo,chosenSteps,sound]);
 useEffect(()=>{let current=true;if(authorized)void composerAssets(call,workspace.id,project.id,[]).then(page=>{if(current){setAssets(page.items);setAssetCursor(page.nextCursor);}}).catch(e=>{if(current)fail('Your pictures were not loaded',(e as Error).message,()=>{clear();setReread(v=>v+1);});});return()=>{current=false;};},[authorized,call,workspace.id,project.id,reread]);
 const images=assets.filter(a=>a.media_type==='image');
 let problem='';try{if(!model)throw new Error('No first-and-last-frame model is available.');qualifyKeyframeTiming(model,planKeyframeSegments(frames,prompts),fps);}catch(e){problem=(e as Error).message;}
 const locked=!!busy||!!pending||rendering||!canEdit;
 /* Planning keyframes works on any Run on choice. Animating uses this computer's keyframe models, or without them
    Seedance 2.5 on Comfy Router: one clip per segment, from its first to its last keyframe. */
 const routerModels=routerModelsFor('keyframes'),[routerId,setRouterId]=useState(routerModels[0]?.id??'');
 const routerModel:RouterModel|undefined=localEnabled?undefined:routerModels.find(m=>m.id===routerId)??routerModels[0];
 const canRender=canEdit&&(localEnabled||!!routerModel);
 /* A ComfyUI is connected but has no model for this: the way on takes Animate's place, never a button that does nothing. */
 const noModel=localEnabled&&canEdit&&!pending&&!readyWorker;
 const canGenerateSound=localEnabled&&!!model&&h3GeneratedAudio(model);
 const [sent,setSent]=useState('');
 const [promptFallback,setPromptFallback]=useState(false);
 /* Kept over a reload too: a clip already paid for is not sent again by Try again. */
 const clipSends=useRef<ClipSends>((()=>{try{return JSON.parse(sessionStorage.getItem(`${storageKey}:clips`)??'{}');}catch{return {};}})());
 function keepClips(next:ClipSends){clipSends.current=next;try{sessionStorage.setItem(`${storageKey}:clips`,JSON.stringify(next));}catch{/* this page still keeps them */}}
 async function animateOnRouter(m:RouterModel){
  const runs=routerSegmentRuns(m,project.id,frames,prompts,fps);
  const count=await sendSegmentRuns(runs,clipSends.current,keepClips,run=>call(workspacePath(workspace.id,'runs'),'POST',run));
  setSent(`${count} ${count===1?'clip':'clips'} sent to ${m.title}. They appear in Jobs and in this project's videos.`);onChanged();
 }
 function mentionFrame(index:number){if(locked||activeSegment<0||index<activeSegment||index>activeSegment+1||!frames[index]?.assetId)return;const text=prompts[activeSegment]??'',area=segmentPrompt.current,result=insertReferenceMention(text,area?.selectionStart??text.length,area?.selectionEnd??text.length,`@${index-activeSegment+1}`);setPrompts(old=>old.map((value,i)=>i===activeSegment?result.value:value));requestAnimationFrame(()=>{segmentPrompt.current?.focus();segmentPrompt.current?.setSelectionRange(result.caret,result.caret);});}
 const positionsFor=(index:number)=>model&&index>0?keyframePositions(frames,index,model):[];
 const insertPositions=model?keyframeInsertPositions(frames,model):[];
 const mentionLabel=(index:number)=>!locked&&frames[index]?.assetId&&activeSegment>=0&&index>=activeSegment&&index<=activeSegment+1?`@${index-activeSegment+1}`:null;
 function moveFrame(index:number,value:number){if(!model||locked)return;setFrames(old=>{const options=keyframePositions(old,index,model);if(!options.length)return old;const closest=options.reduce((best,v)=>Math.abs(v-value)<Math.abs(best-value)?v:best);return old.map((frame,i)=>i===index?{...frame,frame:closest}:frame);});}
 function reorder(from:number,to:number){if(locked)return;invalidateSelections();setFrames(old=>moveKeyframeImage(old,from,to));}
 function insertFrame(position:number,drop:KeyframeMediaDrop|null){
  if(locked)return;
  let next;try{next=insertKeyframe(frames,prompts,position);}catch(e){setError((e as Error).message);return;}
  invalidateSelections();setFrames(next.frames);setPrompts(next.prompts);setActiveSegment(next.index-1);
  const index=next.index;if(!drop)return;
  if(drop.kind==='asset')void choose(index,drop.value);
  else if(drop.kind==='files'){if(acceptsMediaType(imageTypes,drop.files[0].type))void upload(index,drop.files[0]);else setError('This media does not match the input. Choose a compatible file.');}
  else void readExampleFile(drop.value,imageTypes).then(file=>upload(index,file)).catch(e=>setError((e as Error).message));
 }
 function removeFrame(index:number){if(locked||frames.length<=2)return;invalidateSelections();const next=removeKeyframe(frames,prompts,index);try{setFrames(model?fitKeyframesToModel(next.frames,fps,model):next.frames);setPrompts(next.prompts);setPicker(null);}catch(e){setError((e as Error).message);}}
 async function choose(index:number,id:string,known?:Asset){
  const epoch=selectionEpoch.current[index]=(selectionEpoch.current[index]??0)+1;
  try{
   if(id)await resolveImageReference(id,known?[known,...assets]:assets,workspace.id,project.id,call);
   if(selectionEpoch.current[index]!==epoch)return;
   setFrames(old=>old.map((frame,i)=>i===index?{...frame,assetId:id}:frame));setPicker(open=>open===index?null:open);setError('');
  }catch(e){if(selectionEpoch.current[index]===epoch)setError((e as Error).message);}
 }
 async function upload(index:number,file:File|null){if(!file){void choose(index,'');return;}const epoch=selectionEpoch.current[index]=(selectionEpoch.current[index]??0)+1;setBusy('upload');try{const asset=await uploadAsset(call,workspace.id,project.id,file);setAssets(old=>[asset,...old.filter(a=>a.id!==asset.id)]);if(selectionEpoch.current[index]===epoch)await choose(index,asset.id,asset);onChanged();}catch(e){if(selectionEpoch.current[index]===epoch)setError((e as Error).message);}finally{setBusy('');}}
 async function moreAssets(){if(!assetCursor||busy)return;setBusy('library');setLibraryError('');try{const page=await call<AssetPage>(workspacePath(workspace.id,`assets?projectId=${encodeURIComponent(project.id)}&cursor=${encodeURIComponent(assetCursor)}`));setAssets(old=>mergeAssets(old,page.items));setAssetCursor(page.nextCursor);}catch(e){setLibraryError((e as Error).message);}finally{setBusy('');}}
 function changeModel(id:string){if(models.some(m=>m.id===id))setModelId(id);}
 async function send(p:Pending){await call(workspacePath(workspace.id,`storyboards/${p.board.id}/renders`),'POST',p.request);setBoard(p.board);setPending(null);try{sessionStorage.removeItem(`${storageKey}:pending`);}catch{}setVersion(v=>v+1);onChanged();}
 async function generate(){if(gate.current||!canRender)return;gate.current=true;setBusy('render');clear();setSent('');setPromptFallback(false);try{
  if(routerModel){await animateOnRouter(routerModel);return;}
  if(pending){await send(pending);return;}
  if(!model||!readyWorker)return;
  /* The same preparation as the canvas's Keyframes node (keyframe-run.ts): shots, read prompts, saved storyboard, request. */
  let made;try{made=await prepareKeyframeRender({call,workspaceId:workspace.id,projectId:project.id,model,workerId:readyWorker.id,frames,prompts,fps,board,
   options:{orientation:canChooseOrientation?orientation:'landscape',turbo,steps,sound:canGenerateSound&&sound},onReading:()=>setBusy('prompt')});}
  catch(e){if(e instanceof KeyframeBoardError){setCreationUncertain(uncertainKeyframeCreation(e.cause instanceof ApiError?e.cause.status:undefined));throw e.cause;}throw e;}
  setPromptFallback(made.promptFallback);setBusy('render');setBoard(made.board);
  const next:Pending={board:made.board,request:made.request};try{sessionStorage.setItem(`${storageKey}:pending`,JSON.stringify(next));}catch{throw new Error('Request tracking is unavailable; no render was submitted.');}setPending(next);await send(next);
 }catch(e){if(e instanceof ApiError&&definitiveKeyframeRejection(e.status)){setPending(null);try{sessionStorage.removeItem(`${storageKey}:pending`);}catch{}}const refused=e instanceof ApiError&&definitiveKeyframeRejection(e.status);fail(refused?'The animation did not start':'The animation may not have started',(e as Error).message,()=>void generateAgain(),'generate');}finally{gate.current=false;setBusy('');}}
 /* A press that stopped part way: Animate sends the rest, this sends every clip anew. */
 const clips=routerModel&&frames.every(f=>f.assetId)?routerSegmentRuns(routerModel,project.id,frames,prompts,fps):[],taken=takenClips(clips,clipSends.current);
 return <div className="cf-production cf-keyframes"><Panel footer={connection&&!localEnabled?<RunHere connection={connection} onComfyKey={onComfyKey}/>:localEnabled&&setupStep?setupStep:noModel&&onModels?<ToolStepSlot step={{kind:'do',action:'models',label:'Open Models',text:'Animating needs a keyframe model on this computer. Models shows what is missing.'}} generate={null} onAction={onModels}/>:<>{!creationUncertain&&card('generate')}<GenerateButton busy={busy==='prompt'||busy==='render'||rendering} label={busy==='prompt'?'Reading keyframes…':pending?'Retry submission':'Animate'} disabled={!canRender||!!busy||rendering||creationUncertain||(routerModel?frames.some(f=>!f.assetId):(!pending&&(!readyWorker||!!problem)))} disabledReason={routerModel?(frames.some(f=>!f.assetId)?'Add a picture to every keyframe':undefined):!localEnabled?'Choose This computer under Run on to animate':!readyWorker?'A ready local model is needed':problem||undefined} onClick={()=>void generate()}/></> }>
  <div className="cf-form">{routerModel&&routerModels.length>1&&<TeamChoice label="Model" display={modelName(routerModel.title)} value={routerModel.id} disabled={!!busy||rendering} options={routerModels.map(m=>modelChoice(m,'Comfy Router'))} onChange={setRouterId}/>}{!localEnabled&&<Meta>{routerModel?`Animates on ${routerModel.title} through Comfy Router, one clip per segment, on your Comfy credits.`:'Choose This computer under Run on to use local keyframe models.'}</Meta>}
   <KeyframeStrip frames={frames.map(f=>({frame:f.frame,filled:!!f.assetId}))} fps={fps} maxFrame={15*fps} disabled={locked} activeSegment={Math.min(activeSegment,frames.length-2)} positions={positionsFor} insertPositions={insertPositions} onMove={moveFrame} onReorder={reorder} onInsert={insertFrame} onRemove={frames.length>2?removeFrame:undefined} mention={mentionLabel} onMention={mentionFrame} end={<IconButton label="About keyframes" onClick={()=>setInfoOpen(true)}><Info size={16}/></IconButton>}
    media={index=><UploadSlot tile label={`Frame ${index+1}`} hint="" accept={imageTypes} kinds={['image']} preview={frames[index].assetId?assetUrl(workspace.id,frames[index].assetId):null} previewKind="image" disabled={locked} removeLabel={frames.length>2?`Remove frame ${index+1}`:`Clear frame ${index+1}`} onBrowse={()=>setPicker(index)} onFile={file=>{if(!file&&frames.length>2)removeFrame(index);else void upload(index,file);}} onAsset={id=>choose(index,id)}/>}/>
   <div>{frames.slice(1).map((frame,index)=><KeyframeSegment key={index} time={`${timeLabel(frames[index].frame,fps).replace(/s$/,'')}–${timeLabel(frame.frame,fps)}`} title={`Segment ${index+1}`} summary={prompts[index]} open={activeSegment===index} onToggle={()=>setActiveSegment(activeSegment===index?-1:index)}><PromptField textareaRef={segmentPrompt} tokens={['@1','@2','@Image 1','@Image 2']} compact label={`Segment ${index+1} prompt (optional)`} placeholder={localEnabled?'Describe the transition or leave it to Keyframes':'Describe this transition'} value={prompts[index]??''} disabled={locked} onChange={value=>setPrompts(old=>old.map((p,i)=>i===index?value:p))}/></KeyframeSegment>)}</div>
   <KeyframeOptions silent={!canGenerateSound}>
    <InlineSelect label="Aspect ratio" value={orientation} disabled={locked||!canChooseOrientation} onChange={setOrientation} options={[{value:'landscape',label:'16:9'},{value:'portrait',label:'9:16'}]}/>
    {localEnabled&&stepOptions.length>1&&<InlineSelect label="Quality" value={String(steps)} disabled={locked} onChange={value=>setChosenSteps(Number(value))} options={stepOptions.map((value,index)=>({value:String(value),label:index===0?'Fast':index===stepOptions.length-1?'Quality':'Standard'}))}/>}
    {canGenerateSound&&<InlineSelect label="Audio" value={sound?'on':'off'} disabled={locked} onChange={value=>setSound(value==='on')} options={[{value:'on',label:'Sound'},{value:'off',label:'Muted'}]}/>}
   </KeyframeOptions>
   {sent&&<Meta>{sent}</Meta>}
   {taken>0&&<><Meta>{taken} of {clips.length} clips are already sent. Animate sends only the rest.</Meta><Button data-once variant="ghost" disabled={!canRender||!!busy} onClick={()=>{keepClips({});void generate();}}>Render all {clips.length} again, paying for each</Button></>}
   {promptFallback&&<Meta>Some images could not be read by the local prompt model. Their transitions use the keyframes directly.</Meta>}
   {trouble?.at==='frames'&&<FieldNote>{plainProblem(trouble.raw).text}</FieldNote>}{card()}
   {creationUncertain&&<ProblemCard tone="needs" title="The animation may have started" text="Look at your results before making another one." details={trouble?.raw}/>}
  </div>
 </Panel><ProductionContent><ToolHero kind="keyframes"/>{board&&<StoryboardResults key={`${board.id}:${version}`} boardId={board.id} boardRevision={board.revision} workspace={workspace} user={user} call={call} authorized={authorized} canEdit={canEdit} version={version} onActiveChange={setRendering}/>}<StoryboardLibrary workspace={workspace.id} assets={assets} disabled={locked} onSelect={id=>{const empty=frames.findIndex(f=>!f.assetId);void choose(empty<0?Math.max(0,activeSegment):empty,id);}}/><ExampleTiles kind="video"/></ProductionContent>
 <Dialog open={infoOpen} title="Key frames" onClose={()=>setInfoOpen(false)}><Meta>Add two to four images, position the keyframes and describe each transition. The timeline snaps near whole seconds. If the model cannot end at the requested time, the closest supported time is shown.</Meta><LabeledRow label="Model"><InlineSelect label="Keyframe model" value={model?.id??''} disabled={locked||!models.length} onChange={changeModel} options={models.map(m=>modelChoice(m))}/></LabeledRow></Dialog>
 <MediaPickerDialog open={picker!==null} title="Choose a keyframe" onClose={()=>setPicker(null)} disabled={locked}
  items={images.map(image=>({id:image.id,src:assetUrl(workspace.id,image.id),label:image.name}))}
  onPick={id=>{if(picker!==null)void choose(picker,id);}}
  upload={{accept:imageTypes,kinds:['image'],hint:'Choose, drop or paste a picture',onFile:file=>{if(picker!==null)void upload(picker,file);}}}
  onLoadMore={assetCursor?()=>void moreAssets():undefined} loadingMore={busy==='library'} loadMoreError={libraryError||undefined}/>
 </div>;
}

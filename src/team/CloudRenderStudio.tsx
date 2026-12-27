import {WorkflowDescription} from "./workflow-info";
import {Fragment,useEffect,useRef,useState} from 'react';
import {FieldNote} from '../ds/field-note';
import {useActionProblem,useLatest} from './action-problem';
import {plainProblem} from './problems';
import {failedTitle,runFailure} from './run-failures';
import {Block,Button,Collapsible,ConfirmDialog,Dialog,EmptyState,GenerateButton,LinkButton,Meta,ModelCard,Page,Panel,ParamButton,Params,PromptField,Row,Split,TextField,Toolbar} from '../ds';
import {Clock,Maximize2} from 'lucide-react';
import {OWN_KEY_NAMES} from './own-keys';
import {h3ReferenceDurationNote,routerManifest,routerModelsFor,type CloudFeature,type RouterModel} from '../capabilities/router-models';
import {TeamMediaInput} from './TeamMediaInput';
import {TeamRuns} from './TeamLibrary';
import {AppOnly,RunHere,useFreeRenders} from './RunHere';
import {FreePicture} from './FreePicture';
import {TrimToFit} from './TrimToFit';
import {TeamChoice} from './TeamChoice';
import {ToolHero,type HeroKind} from './heroes';
import type {Connection} from './navigation';

/** The same encouraging hero as the local tool, above the cloud tool's results. */
const HERO:Partial<Record<CloudFeature,HeroKind>>={'image-to-3d':'model3d','video-create':'create',effects:'effects',restyle:'restyle','replace-character':'replace',openjutsu:'replace','object-swap':'swap','motion-transfer':'motion','video-edit':'edit',keyframes:'keyframes','image-create':'picture','image-edit':'imageedit','image-angles':'angles','image-relight':'relight'};
import {ApiError,composerAssets,mergeAssets,uploadAsset,workspacePath,type Asset,type AssetPage,type Call,type Project,type Run,type User,type Workspace} from './api';
import {insertReferenceMention,modelPromptReferences} from './prompt-reference';
import {cloudUploadType} from './cloud-upload-type';
import {modelChoice} from "./model-option";
/* Size and time of the result stay in the panel's row, never in Advanced (rule 66). */
const FRAME_IDS=['resolution','duration','width','height'];
const SIZE_PRESETS:Array<[number,number]>=[[1024,1024],[1344,768],[768,1344],[1536,1024],[1024,1536],[2048,2048]];
/** A width and height pair offered as a few common shapes within the model's limits, plus the current value. */
export function pixelSize(controls:Array<{id:string;default?:unknown;min?:number;max?:number}>){
  const width=controls.find(c=>c.id==='width'),height=controls.find(c=>c.id==='height');
  if(!width||!height)return undefined;
  const fits=([w,h]:[number,number])=>w>=(width.min??0)&&w<=(width.max??Infinity)&&h>=(height.min??0)&&h<=(height.max??Infinity);
  return {width,height,options:SIZE_PRESETS.filter(fits)};
}

type Intent={projectId:string;idempotencyKey:string;capabilityId:string;version:string;routeId:string;inputs:Record<string,string>;controls:Record<string,string|number|boolean>;audioPolicy:'mute'|'replace';consent:{cloudCredits:true}};
type Draft={model:string;inputs:Record<string,string>;controls:Record<string,string|number|boolean>;pending?:Intent};
const defaults=(m:RouterModel)=>Object.fromEntries(m.controls.map(c=>[c.id,c.default as string|number|boolean]));
const labels:Record<CloudFeature,string>={'image-to-3d':'Image to 3D','image-cutout':'Cut out','video-cutout':'Remove background',talk:'Make it talk',effects:'Effect clips',keyframes:'Animate keyframes','video-upscale':'Sharpen and upscale','image-upscale':'Upscale image','image-create':'Create image','image-edit':'Edit image','image-angles':'Angles','image-relight':'Relight','video-create':'Create video','video-edit':'Edit video','replace-character':'Replace character','motion-transfer':'Motion transfer',restyle:'Restyle','object-swap':'Object swap',openjutsu:'OpenJutsu · H3 API',unsupported:'Cloud rendering'};
/* The choice that defines a run (which effect, how much larger) sits above the prompt, not under Advanced. */
const LEAD_IDS=['effect','voice','upscale_factor','desired_increase','background_color'];
const changeFeatures:CloudFeature[]=['replace-character','motion-transfer','object-swap','restyle','video-upscale','video-cutout'];
function restored(key:string,models:RouterModel[],incoming?:{inputs:Record<string,string>;prompt:string}):Draft{
 let draft:Draft|undefined;try{const d=JSON.parse(localStorage.getItem(key)??'null') as Draft;if(d&&models.some(m=>m.id===d.model)&&d.inputs&&d.controls)draft=d;}catch{}
 const m=models.find(m=>m.id===draft?.model)??models[0];draft??={model:m?.id??'',inputs:{},controls:m?defaults(m):{}};
 if(incoming&&!draft.pending&&m){draft.inputs={...draft.inputs,...Object.fromEntries(m.inputs.filter(p=>incoming.inputs[p.id]).map(p=>[p.id,incoming.inputs[p.id]]))};if(incoming.prompt)draft.controls={...draft.controls,prompt:incoming.prompt};}
 return draft;
}
/** Shared by creative surfaces. Media stays in the same project; only execution changes. */
export function CloudRenderStudio({feature,workspace,project,user,hosted,call,version,canEdit,onQueued,onSettings,onLocal,onFeature,incoming,connection}:{feature:CloudFeature;workspace:Workspace;project:Project;user:User;/** Hosted app (a guest account), from the navigation audience. */hosted:boolean;connection?:Connection;call:Call;version:number;canEdit:boolean;onQueued:()=>void;onSettings:()=>void;onLocal:()=>void;onFeature?:(f:CloudFeature)=>void;incoming?:{inputs:Record<string,string>;prompt:string}}){
 const models=routerModelsFor(feature),key=`comfyfield.router.v1:${user.id}:${workspace.id}:${project.id}:${feature}`;
 const [draft,setDraft]=useState<Draft>(()=>restored(key,models,incoming)),[assets,setAssets]=useState<Asset[]>([]),[connected,setConnected]=useState<boolean|null>(null),[ownKeys,setOwnKeys]=useState<string[]>([]),[busy,setBusy]=useState(''),[confirm,setConfirm]=useState(false),[advanced,setAdvanced]=useState(false),[secret,setSecret]=useState(''),[keyWrong,setKeyWrong]=useState('');
 const {problem,fail,clear,card}=useActionProblem(),[reread,setReread]=useState(0),queueAgain=useLatest(queue);
 /* A wrong or unusable file is said under its own input. */
 const mediaNote=(role:string)=>problem?.at===role?<FieldNote>The file was not added. {plainProblem(problem.raw).text}</FieldNote>:null;
 const model=models.find(m=>m.id===draft.model)??models[0],locked=!!busy||!!draft.pending;
 /* BYOK: a model with a route for a provider this workspace has its own key for runs there. */
 const ownRoute=model?routerManifest(model).routes.find(r=>r.id!=='router'&&ownKeys.includes(r.provider))?.id:undefined,ready=!!connected||!!ownRoute;
 const free=useFreeRenders(call,hosted&&connected===false&&!ownRoute);
 /* Nothing connected on the website: the choice stands where Generate would. */
 const checking=connection==="checking"&&!ownRoute,choose=hosted&&!ownRoute&&(connected===false||connected===null&&connection==="pc-or-comfy");
 const queueGate=useRef(false);
 const promptArea=useRef<HTMLTextAreaElement>(null);
 const imagePorts=model?.inputs.filter(p=>p.type==='image'&&draft.inputs[p.id])??[],mentionLabels=imagePorts.map((_,index)=>`@${index+1}`);
 function mentionImage(id:string){if(locked||!canEdit)return;const index=imagePorts.findIndex(p=>p.id===id);if(index<0)return;const value=String(draft.controls.prompt??''),area=promptArea.current,inserted=insertReferenceMention(value,area?.selectionStart??value.length,area?.selectionEnd??value.length,mentionLabels[index]);setDraft(d=>({...d,controls:{...d.controls,prompt:inserted.value}}));requestAnimationFrame(()=>{promptArea.current?.focus();promptArea.current?.setSelectionRange(inserted.caret,inserted.caret);});}
 const assetEpoch=useRef(0),loadingAssetsRef=useRef(false);
 const selectionEpoch=useRef<Record<string,number>>({});
 useEffect(()=>()=>{for(const role of Object.keys(selectionEpoch.current))selectionEpoch.current[role]++;},[workspace.id,project.id,model?.id]);
 /* The run just sent: a failure before or during generation shows here, not only in Jobs. */
 const [watching,setWatching]=useState('');
 useEffect(()=>{if(!watching)return;let active=true;const timer=setInterval(()=>{void call<Run&{error?:string|null}>(workspacePath(workspace.id,`runs/${encodeURIComponent(watching)}`)).then(run=>{if(!active)return;if(['failed','canceled'].includes(String(run.state))){if(runFailure(run))fail(failedTitle(model?.output),run.error??'',()=>setConfirm(true),'generate');setWatching('');}else if(run.state==='succeeded')setWatching('');}).catch(()=>{});},3000);return()=>{active=false;clearInterval(timer);};},[watching,call,workspace.id]);
 async function chooseMedia(role:string,id:string){
  const epoch=selectionEpoch.current[role]=(selectionEpoch.current[role]??0)+1;
  clear();
  if(!id){setDraft(d=>({...d,inputs:{...d.inputs,[role]:''}}));return;}
  try{
   const media=assets.find(item=>item.id===id)??await call<Asset>(workspacePath(workspace.id,`assets/${encodeURIComponent(id)}`));
   if(selectionEpoch.current[role]!==epoch)return;
   const port=model?.inputs.find(item=>item.id===role);
   if(!media||media.id!==id||media.project_id!==project.id||media.media_type!==port?.type)throw new Error('Choose compatible media from this project.');
   setAssets(old=>[media,...old.filter(item=>item.id!==id)]);
   setDraft(d=>({...d,inputs:{...d.inputs,[role]:id}}));
  }catch(e){if(selectionEpoch.current[role]===epoch)fail('The file was not added',(e as Error).message,undefined,role);}
 }
 const [assetCursor,setAssetCursor]=useState<string|null>(null),[loadingAssets,setLoadingAssets]=useState(false),[assetPageError,setAssetPageError]=useState('');
 const [trimRole,setTrimRole]=useState('');
 const inputKey=Object.values(draft.inputs).filter(Boolean).join(',');
 useEffect(()=>{try{localStorage.setItem(key,JSON.stringify(draft));}catch{}},[key,draft]);
 useEffect(()=>{let active=true;const epoch=++assetEpoch.current;setAssetCursor(null);setAssetPageError('');void Promise.all([call<{connected:boolean;ownKeys?:string[]}>(workspacePath(workspace.id,'router-models')),composerAssets(call,workspace.id,project.id,inputKey.split(',').filter(Boolean))]).then(([state,media])=>{if(active&&epoch===assetEpoch.current){setConnected(state.connected);setOwnKeys(state.ownKeys??[]);setAssets(media.items);setAssetCursor(media.nextCursor);}}).catch(e=>{if(active)fail('Your files were not loaded',(e as Error).message,()=>{clear();setReread(v=>v+1);});});return()=>{active=false;assetEpoch.current++;};},[call,workspace.id,project.id,version,inputKey,reread]);
 const selectedVideo=assets.find(a=>a.id===draft.inputs.source_video&&a.project_id===project.id&&a.media_type==='video');
 useEffect(()=>{if(model?.kind!=='h3-reference'||!selectedVideo||selectedVideo.metadata?.durationSeconds)return;let active=true;const id=selectedVideo.id;void call<Asset>(workspacePath(workspace.id,`assets/${encodeURIComponent(id)}?probeVideo=1`)).then(asset=>{if(active&&asset.project_id===project.id&&asset.metadata?.durationSeconds)setAssets(old=>old.map(a=>a.id===id?{...a,metadata:{...a.metadata,durationSeconds:asset.metadata!.durationSeconds}}:a));}).catch(()=>{});return()=>{active=false;};},[call,workspace.id,project.id,model?.kind,selectedVideo?.id,selectedVideo?.metadata?.durationSeconds]);
 async function moreAssets(){if(!assetCursor||loadingAssetsRef.current)return;const epoch=assetEpoch.current;loadingAssetsRef.current=true;setLoadingAssets(true);setAssetPageError('');try{const page=await call<AssetPage>(workspacePath(workspace.id,`assets?projectId=${encodeURIComponent(project.id)}&cursor=${encodeURIComponent(assetCursor)}`));if(epoch===assetEpoch.current){setAssets(old=>mergeAssets(old,page.items));setAssetCursor(page.nextCursor);}}catch{if(epoch===assetEpoch.current)setAssetPageError('Could not load more files. Try again.');}finally{loadingAssetsRef.current=false;setLoadingAssets(false);}}
 const freeWorker=feature==='image-create'&&hosted&&connected===false&&!ownRoute&&free?.signedIn?free.workers?.find(item=>item.workspaceId===workspace.id):undefined;
 if(free&&freeWorker)return <FreePicture free={free} workerId={freeWorker.id} workspace={workspace} project={project} user={user} call={call} version={version} canEdit={canEdit} onQueued={onQueued} onComfyKey={onSettings}/>;
 if(!models.length&&hosted)return <Page narrow><AppOnly tool={labels[feature]}/></Page>;
 if(!models.length)return <Page narrow><EmptyState title="No compatible BYOK cloud model" text="CreativeField has no reviewed Comfy Router contract for this tool yet. Use this computer, or connect a Comfy Cloud worker in settings. Choosing a target never starts a render." action={<><Button variant="secondary" onClick={onLocal}>Use this computer</Button><Button variant="ghost" onClick={onSettings}>Cloud settings</Button></>}/></Page>;
 async function connect(){const key=secret.trim();if(!/^comfyui-\S+$/.test(key)){setKeyWrong('A Comfy workspace API key starts with comfyui-. Copy it from platform.comfy.org.');return;}setKeyWrong('');setBusy('key');clear();try{await call(workspacePath(workspace.id,'provider-connections'),'POST',{providerId:'comfy-router',secret:secret.trim()});setSecret('');setConnected(true);onQueued();}catch(e){fail('The key was not saved',(e as Error).message,()=>void connect(),'key');}finally{setBusy('');}}
 async function upload(role:string,file:File){
  const epoch=selectionEpoch.current[role]=(selectionEpoch.current[role]??0)+1;
  file=cloudUploadType(file);
  // Say at once, in this panel, why a file is not taken, instead of failing quietly.
  const video=model?.inputs.find(p=>p.id===role)?.type==='video',h3=model?.kind==='h3-reference',okType=video?(h3?['video/mp4','video/quicktime','video/webm'].includes(file.type)||/\.(mp4|mov|webm)$/i.test(file.name):['video/mp4','video/quicktime'].includes(file.type)||/\.(mp4|mov)$/i.test(file.name)):(h3?['image/png','image/jpeg','image/webp','image/gif'].includes(file.type)||/\.(png|jpe?g|webp|gif)$/i.test(file.name):['image/png','image/jpeg'].includes(file.type)||/\.(png|jpe?g)$/i.test(file.name));
  if(!okType){fail('The file was not added',video?(h3?'Choose an MP4, MOV or WebM video.':'This model takes MP4 or MOV videos. Convert the file first, or choose one from the library.'):(h3?'Choose a PNG, JPEG, WebP or GIF picture.':'This model takes PNG or JPEG pictures. Convert the file first, or choose one from the library.'),undefined,role);return;}
  if(video&&!h3&&file.size>100*1024*1024){fail('The file was not added','The video is larger than 100 MB. Trim or compress it first.',undefined,role);return;}
  setBusy(role);clear();try{const a=await uploadAsset(call,workspace.id,project.id,file);if(selectionEpoch.current[role]===epoch){setAssets(old=>[a,...old]);setDraft(d=>({...d,inputs:{...d.inputs,[role]:a.id}}));}}catch(e){if(selectionEpoch.current[role]===epoch)fail('The file was not added',(e as Error).message,undefined,role);}finally{setBusy('');}}
 async function queue(){
  if(!model||queueGate.current)return;queueGate.current=true;setConfirm(false);setBusy('render');clear();
  const controls=model.kind.startsWith('kling')||!model.controls.some(c=>c.id==='prompt')?draft.controls:{...draft.controls,prompt:modelPromptReferences(String(draft.controls.prompt??''),'plain',imagePorts.length)};
  const intent=draft.pending??{projectId:project.id,idempotencyKey:crypto.randomUUID(),capabilityId:model.id,version:'1.0.0',routeId:ownRoute??'router',inputs:Object.fromEntries(model.inputs.filter(p=>draft.inputs[p.id]).map(p=>[p.id,draft.inputs[p.id]])),controls,audioPolicy:model.kind==='h3-reference'?'replace' as const:'mute' as const,consent:{cloudCredits:true as const}};
  // Save before HTTP so an ambiguous acknowledgement cannot mint a second paid request.
  setDraft(d=>({...d,pending:intent}));try{localStorage.setItem(key,JSON.stringify({...draft,pending:intent}));}catch{}
  try{const run=await call<Run>(workspacePath(workspace.id,'runs'),'POST',intent);setDraft(d=>({...d,pending:undefined}));setWatching(run?.id??'');onQueued();}catch(e){if(e instanceof ApiError&&[400,401,402,403,404,422].includes(e.status)){setDraft(d=>({...d,pending:undefined}));fail('The render was not started',(e as Error).message,()=>setConfirm(true),'generate');}else fail('It is not certain the render started',(e as Error).message,()=>void queueAgain(),'generate');}finally{queueGate.current=false;setBusy('');}
 }
 const missing=model?.inputs.some(p=>p.required&&!draft.inputs[p.id]),invalid=model?.controls.some(c=>{const v=draft.controls[c.id];return c.type==='string'?!['h3-reference','h3-effect','bfl-video-upscale'].includes(model.kind)&&!String(v??'').trim():c.type==='select'?!c.options?.includes(v as string|number):typeof v!=='number'||!Number.isFinite(v)||c.min!==undefined&&v<c.min||c.max!==undefined&&v>c.max;});
 const durationNote=model?.kind==='h3-reference'&&selectedVideo?h3ReferenceDurationNote(selectedVideo.metadata?.durationSeconds):undefined;
 const titles=Object.fromEntries(models.map(m=>[m.id,`${m.title} · Comfy Router`]));
 return <Page><WorkflowDescription title={model?.title??labels[feature]}><Meta>{ownRoute?`Runs on your own ${OWN_KEY_NAMES[ownRoute]??ownRoute} key and its credits.`:'Comfy Router cloud rendering uses your connected Comfy workspace credits. A cost estimate is unavailable; check the provider price before rendering.'}</Meta>{model?.kind==='h3-reference'&&<Meta>Experimental H3 reference-to-video API, not the original OpenJutsu swap workflow. Scene, motion, identity and overlay cleanup are not qualified. H3 may generate audio; the original soundtrack is not guaranteed. A saved scene still can be an extra reference.</Meta>}<LinkButton href="https://platform.comfy.org" target="_blank" rel="noopener noreferrer">Comfy models and billing</LinkButton></WorkflowDescription><Split><Panel footer={model?<>{card('generate')}{checking?null:choose?<RunHere onComfyKey={onSettings} free={free}/>:<GenerateButton busy={busy==='render'} label={draft.pending?'Retry submission':'Generate in cloud'} disabled={!canEdit||!!busy||!ready||!!missing||!!invalid} disabledReason={!ready?(hosted?'Choose how to render first':'Connect Comfy Router first'):missing?'Add the required media':invalid?'Complete the prompt and settings':undefined} onClick={()=>draft.pending?void queue():setConfirm(true)}/>}</>:undefined}>
  <div className="cf-form">
   {/* The panel's top card is the model picker when there is more than one cloud model for this tool. */}
   {model&&models.length>1?<TeamChoice variant="model" label="Model" display={labels[feature]} subtitle={model.title} value={model.id} disabled={locked} onChange={id=>{const next=models.find(m=>m.id===id);if(next)setDraft(d=>({model:next.id,inputs:d.inputs,controls:defaults(next)}));}} options={models.map(m=>modelChoice(m,"Comfy Router"))}/>:<ModelCard title={labels[feature]} subtitle={model?model.title:"Comfy Router"}/>}
   {card()}
   {connected===false&&!ownRoute&&!hosted&&<Collapsible title="Comfy API key" arrow="end">
    <Meta>Connect your Comfy workspace API key. Models use that workspace’s credits; connecting does not start a render.</Meta>
    {workspace.role==='admin'?<><TextField label="Comfy API key" type="password" autoComplete="new-password" value={secret} onChange={v=>{setSecret(v);setKeyWrong('');clear();}}/>{keyWrong&&<FieldNote>{keyWrong}</FieldNote>}<Toolbar><Button variant="primary" disabled={!!busy} onClick={()=>void connect()}>{busy==='key'?'Connecting…':'Connect Comfy Router'}</Button><LinkButton href="https://platform.comfy.org/profile/api-keys" target="_blank" rel="noopener noreferrer">Get a key</LinkButton></Toolbar>{card('key')}</>:<Meta>Ask a workspace admin to connect Comfy Router in Providers / keys.</Meta>}
   </Collapsible>}
   {model&&<>
    {changeFeatures.includes(feature)&&onFeature&&<Row label="Change" display={labels[feature]} value={feature} disabled={locked} onChange={id=>onFeature(id as CloudFeature)} options={changeFeatures.map(f=>({value:f,label:labels[f]}))}/>}
    {model.inputs.map(p=><Fragment key={p.id}><TeamMediaInput projectId={project.id} onReferenceClick={p.type==='image'&&draft.inputs[p.id]&&canEdit&&!locked?()=>mentionImage(p.id):undefined} onLoadMore={assetCursor?()=>void moreAssets():undefined} loadingMore={loadingAssets} loadMoreError={assetPageError} workspace={workspace.id} label={p.label} type={p.type} accept={p.type==='video'?(model.kind==='h3-reference'?'video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm':'video/mp4,video/quicktime'):(model.kind==='h3-reference'?'image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif':'image/png,image/jpeg')} hint={p.type==='video'?(model.kind==='h3-reference'?'Short clips are extended with a still final frame':'MP4 or MOV · 3–10 seconds · 720p–2160p · 24–60 fps'):(model.kind==='h3-reference'?'Images are prepared automatically':'PNG or JPEG · 10 MB combined references')} file={null} selected={assets.find(a=>a.id===draft.inputs[p.id])} options={assets.filter(a=>a.media_type===p.type&&(p.type==='image'?(model.kind==='h3-reference'?['image/png','image/jpeg','image/webp','image/gif']:['image/png','image/jpeg']).includes(a.content_type):(model.kind==='h3-reference'?['video/mp4','video/quicktime','video/webm']:['video/mp4','video/quicktime']).includes(a.content_type)))} uploading={busy===p.id?'Uploading…':undefined} disabled={!canEdit||locked} canUpload={canEdit} onFile={file=>{if(file)void upload(p.id,file);}} onSelect={id=>void chooseMedia(p.id,id)} onUpload={()=>{}} onTrim={model.kind==='h3-reference'&&p.type==='video'?()=>setTrimRole(p.id):undefined}/>{mediaNote(p.id)}</Fragment>)}
    {durationNote&&<Meta>{durationNote}</Meta>}
    {model.kind==='h3-reference'&&draft.inputs.source_video&&<TrimToFit workspace={workspace} project={project} call={call} assetId={draft.inputs.source_video} maxSeconds={15} open={!!trimRole} onClose={()=>setTrimRole('')} onTrimmed={id=>{setDraft(d=>({...d,inputs:{...d.inputs,source_video:id}}));onQueued();}}/>}
    {model.controls.filter(c=>LEAD_IDS.includes(c.id)&&c.type==='select').map(c=><Row key={c.id} label={c.label} display={String(draft.controls[c.id])} value={String(draft.controls[c.id])} disabled={locked} options={c.options!.map(v=>({value:String(v),label:String(v)}))} onChange={v=>setDraft(d=>({...d,controls:{...d.controls,[c.id]:c.options?.find(option=>String(option)===v)??v}}))}/>)}
    {model.controls.some(c=>c.id==='prompt')&&<PromptField textareaRef={promptArea} tokens={mentionLabels} label={model.controls.find(c=>c.id==='prompt')?.label??'Prompt'} placeholder="Describe the result you want" value={String(draft.controls.prompt??'')} disabled={locked||!canEdit} onChange={prompt=>setDraft(d=>({...d,controls:{...d.controls,prompt}}))}/>}
    {model.controls.some(c=>FRAME_IDS.includes(c.id))&&<Params>{model.controls.filter(c=>c.id==='resolution'||c.id==='duration').sort((a,b)=>a.id==='resolution'?-1:b.id==='resolution'?1:0).map(c=>{const value=draft.controls[c.id]??c.default, options=c.type==='select'?(c.options??[]):Array.from({length:Math.max(0,Math.floor((c.max??10)-(c.min??1))+1)},(_,i)=>(c.min??1)+i);return <ParamButton<string|number> key={c.id} disabled={locked} title={c.id==='duration'?'Duration':'Size'} icon={c.id==='duration'?<Clock size={16}/>:<Maximize2 size={16}/>} label={`${value??''}${c.id==='duration'?'s':''}`} value={value as string|number} options={options.map(v=>({value:v,label:`${v}${c.id==='duration'?' seconds':''}`}))} onChange={v=>setDraft(d=>({...d,controls:{...d.controls,[c.id]:v}}))}/>;})}{pixelSize(model.controls)&&(()=>{const {width,height,options}=pixelSize(model.controls)!,w=Number(draft.controls.width??width.default),h=Number(draft.controls.height??height.default);return <ParamButton<string> disabled={locked} title="Size" icon={<Maximize2 size={16}/>} label={`${w} × ${h}`} value={`${w}x${h}`} options={options.map(([ow,oh])=>({value:`${ow}x${oh}`,label:`${ow} × ${oh}`}))} onChange={v=>{const [nw,nh]=v.split('x').map(Number);setDraft(d=>({...d,controls:{...d.controls,width:nw,height:nh}}));}}/>;})()}</Params>}
    {model.controls.some(c=>c.id!=='prompt'&&!FRAME_IDS.includes(c.id)&&!LEAD_IDS.includes(c.id))&&<Row subtle label="Advanced settings" display="Optional controls" onClick={()=>setAdvanced(true)}/>}
    <Dialog className="ds-advanced-dialog" open={advanced} title="Advanced" onClose={()=>setAdvanced(false)} footer={<Button variant="primary" onClick={()=>setAdvanced(false)}>Done</Button>}>
    {model.controls.filter(c=>c.id!=='prompt'&&!FRAME_IDS.includes(c.id)&&!LEAD_IDS.includes(c.id)).map(c=>c.type==='select'?<Row key={c.id} label={c.label} display={String(draft.controls[c.id])} value={String(draft.controls[c.id])} disabled={locked} options={c.options!.map(v=>({value:String(v),label:String(v)}))} onChange={v=>setDraft(d=>({...d,controls:{...d.controls,[c.id]:c.options?.find(option=>String(option)===v)??v}}))}/>:<TextField key={c.id} label={c.label} type="number" min={c.min} max={c.max} value={String(draft.controls[c.id]??'')} disabled={locked} onChange={v=>setDraft(d=>({...d,controls:{...d.controls,[c.id]:Number(v)}}))}/>)}
    </Dialog>
    <Toolbar>    {connected&&!hosted&&workspace.role==='admin'&&<Button variant="ghost" onClick={onSettings}>Manage keys</Button>}</Toolbar>
   </>}
   {!model&&<EmptyState title="No compatible cloud model connected for this tool" text="This tool has no verified Comfy Router integration yet. Your local workflow remains available." action={<Button variant="secondary" onClick={onLocal}>Use this computer</Button>}/>}
  </div>
 </Panel><Block>{HERO[feature]&&<ToolHero kind={HERO[feature]!} usable={!!ownRoute}/>}<TeamRuns examples={model?.output==="model3d"?undefined:"video"} workspace={workspace} project={project} user={user} call={call} canEdit={canEdit} authorized version={version} titles={titles} capabilityId={models.map(m=>m.id)} feed={model?.output==="model3d"?undefined:{kind:"video",capabilities:[...models.map(m=>m.id)],current:models.map(m=>m.id)}}/></Block></Split>
 <ConfirmDialog open={confirm} title={`Render with ${model?.title??'Comfy Router'}?`} text={ownRoute?`This sends the prompt and selected media to ${OWN_KEY_NAMES[ownRoute]??ownRoute} and spends credits on your own key there. The cost estimate is unavailable.`:'This sends the selected media to Comfy Router and its model provider, and spends your Comfy workspace credits. The cost estimate is unavailable. Only continue if you accept the current provider price.'} confirmLabel="Use credits and render" onCancel={()=>setConfirm(false)} onConfirm={()=>void queue()}/>
 </Page>;
}

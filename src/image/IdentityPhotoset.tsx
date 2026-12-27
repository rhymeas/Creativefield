import {useEffect,useRef,useState} from "react";
import {Button,Collapsible,Meta,PromptField,Toolbar} from "../ds";
import {ProblemCard,type ProblemCardProps} from "../ds/problem-card";
import {plainProblem} from "../team/problems";
import {nativeWorkflowHash} from "../team/workflow-navigation";
import type {CapabilityManifestV2} from "../capabilities/types";
import {type Call,postRun} from "../team/api";
import {characterSheetControls,characterSheetPrompt} from "../capabilities/character-sheet";
import {imageRunBodies,type ImageDraft} from "./image-state";
import {photoSheetFile,useSheetSource} from "./useSheetSource";
import {uploadAsset} from "../team/canvas/boards-api";
import {hasUnresolvedLegacyPhotoset,identityPhotosetCanResume,identityPhotosetDrafts,identityPhotosetStorageKey,readIdentityPhotoset,submitIdentityPhotoset,type IdentityPhotosetRecipe as Recipe} from "./identity-photoset";

type Props={variant?:"character"|"remix"|"ad";manifest:CapabilityManifestV2;draft:ImageDraft;workspaceId:string;projectId:string;userId:string;workerId:string;allowed:boolean;disabled:boolean;call:Call;onChanged:()=>void;onBusy:(busy:boolean)=>void};
export function IdentityPhotoset({variant="character",manifest,draft,workspaceId,projectId,userId,workerId,allowed,disabled,call,onChanged,onBusy}:Props){
  const key=identityPhotosetStorageKey({userId,workspaceId,projectId,model:manifest.id},variant);
  const [initial]=useState(()=>{try{const raw=sessionStorage.getItem(key),recipe=readIdentityPhotoset(raw,{userId,workspaceId,projectId,model:manifest.id});return {recipe,problem:raw!==null&&!recipe?"invalid" as const:null};}catch{return {recipe:null,problem:"unavailable" as const};}});
  const [recipe,setRecipe]=useState<Recipe|null>(initial.recipe),[storageProblem,setStorageProblem]=useState<"invalid"|"unavailable"|null>(initial.problem);
  const [legacyPending]=useState(()=>{if(variant==="character")return false;try{return hasUnresolvedLegacyPhotoset(sessionStorage.getItem(identityPhotosetStorageKey({userId,workspaceId,projectId,model:manifest.id},"character")),{userId,workspaceId,projectId,model:manifest.id});}catch{return true;}});
  const [text,setText]=useState(""),[busy,setBusy]=useState(false),[failed,setFailed]=useState<{raw:string;sheet:boolean}>();
  const stop=useRef(false),submitting=useRef(false),mounted=useRef(true);
  useEffect(()=>()=>{mounted.current=false;stop.current=true;onBusy(false);},[]);
  function persist(value:Recipe){sessionStorage.setItem(key,JSON.stringify(value));if(mounted.current)setRecipe(value);}
  async function queue(){
    if(submitting.current||storageProblem||disabled||!allowed||!workerId||(legacyPending&&!recipe)||(recipe&&!identityPhotosetCanResume(recipe,workerId,manifest.version)))return;
    submitting.current=true;stop.current=false;setBusy(true);onBusy(true);setFailed(undefined);
    try{
      let current=recipe??{id:crypto.randomUUID(),workspaceId,projectId,userId,workerId,model:manifest.id,version:manifest.version,drafts:identityPhotosetDrafts(manifest,draft,text),accepted:{}};
      persist(current);
      await submitIdentityPhotoset(current,manifest,call,persist,()=>stop.current,onChanged);
    }catch(e){if(mounted.current)setFailed({raw:(e as Error).message,sheet:false});}
    finally{submitting.current=false;if(mounted.current){setBusy(false);onBusy(false);}}
  }
  const sheetSource=useSheetSource({call,workspaceId});
  async function generateSheet(){
    if(submitting.current||disabled||!allowed||!workerId)return;
    /* A photo the app did not make: the person chooses to redraw it or keep it as it is (, sheet-source.ts). */
    const pictures=Object.values(draft.inputs??{}).filter((v):v is string=>typeof v==="string"&&!!v);
    const source=pictures.length?await sheetSource.decide(pictures):"redraw";
    if(!source||submitting.current)return;
    submitting.current=true;setBusy(true);onBusy(true);setFailed(undefined);
    try{
      if(source==="keep"){await uploadAsset(call,workspaceId,projectId,await photoSheetFile(workspaceId,pictures));onChanged();return;}
      const hasRef=pictures.length>0;
      const next:ImageDraft={...structuredClone(draft),presetId:undefined,controls:{...draft.controls,...characterSheetControls(manifest),prompt:characterSheetPrompt({subject:String(draft.controls.prompt??""),hasReference:hasRef})}};
      const bodies=imageRunBodies({projectId,workerId,routeId:"local",idempotencyKey:crypto.randomUUID()},manifest,next);
      for(const body of bodies)await postRun(call,workspaceId,body);
      onChanged();
    }catch(e){if(mounted.current)setFailed({raw:(e as Error).message,sheet:true});}
    finally{submitting.current=false;if(mounted.current){setBusy(false);onBusy(false);}}
  }
  const count=recipe?Object.keys(recipe.accepted).length:0,complete=!!recipe&&count===recipe.drafts.length;
  const needsOriginal=!!recipe&&!complete&&!identityPhotosetCanResume(recipe,workerId,manifest.version);
  const variations=variant!=="character";
  const forget=()=>{sessionStorage.removeItem(key);setRecipe(null);setFailed(undefined);};
  /* One card above the buttons, the thing to sort out first: never a pile of notices. */
  const card:ProblemCardProps|undefined=
    storageProblem==="invalid"?{title:"The saved batch could not be read",text:"Check Jobs for runs already started. Forgetting it cancels nothing.",action:{label:"Forget saved batch",onClick:()=>{try{sessionStorage.removeItem(key);setStorageProblem(null);}catch{setStorageProblem("unavailable");}}}}
    :storageProblem?{title:"This browser blocks saving the batch",text:"Allow site data for this page, then reload it.",action:{label:"Reload",onClick:()=>location.reload()}}
    :needsOriginal?{tone:"needs",title:"This batch was started with another setup",text:"Switch back to the ComfyUI and model it began with to continue it.",action:recipe?.pending===undefined?{label:variations?"New variations":"New photoset",onClick:forget}:undefined}
    :legacyPending&&!recipe?{tone:"needs",title:"Finish the earlier photoset first",text:"A Character photoset was interrupted. Finish it in Image, then come back.",action:{label:"Open Image",onClick:()=>{location.hash=nativeWorkflowHash(manifest);}}}
    :failed?{title:failed.sheet?"The sheet was not made":variations?"The variations were not all sent":"The photoset was not all sent",text:`${plainProblem(failed.raw).text}${failed.sheet?"":" Trying again makes nothing twice."}`,details:failed.raw,action:{label:"Try again",onClick:()=>void(failed.sheet?generateSheet():queue())}}
    :undefined;
  return <Collapsible title={variant==="ad"?"Product variations":variations?"Image variations":"Character photoset"}>{sheetSource.dialog}<Meta>Enter two to eight variations, one per line. Each uses the same source and references with the prompt above. Results appear in the gallery.</Meta>
    {!allowed&&<Meta>{variations?"Variations":"Photosets"} run on this computer's own graphics card only.</Meta>}
    {!recipe&&<PromptField label="Variations" placeholder={variant==="ad"?"On a marble table in morning light\nAgainst a warm studio backdrop":variations?"A blue jacket in a bright studio\nA red jacket outdoors":"In a studio, wearing a coat\nWalking outdoors, casual clothes"} value={text} onChange={setText} disabled={busy||disabled}/>}
    {recipe&&<Meta>{count} of {recipe.drafts.length} requests submitted. Submitted runs can be canceled individually in the gallery.</Meta>}
    {card&&<ProblemCard {...card}/>}
    <Toolbar>{!complete&&<Button data-once variant="secondary" disabled={!!storageProblem||!allowed||disabled||busy||!workerId||needsOriginal||(legacyPending&&!recipe)} onClick={()=>void queue()}>{recipe?(variations?"Continue variations":"Continue photoset"):(variations?"Generate variations":"Generate photoset")}</Button>}{!variations&&!recipe&&<Button data-once variant="secondary" disabled={!allowed||disabled||busy||!workerId} onClick={()=>void generateSheet()}>3-panel mid-grey sheet</Button>}{busy&&<Button variant="secondary" onClick={()=>{stop.current=true;}}>Stop adding runs</Button>}{recipe&&!busy&&recipe.pending===undefined&&<Button variant="ghost" onClick={forget}>{variations?"New variations":"New photoset"}</Button>}</Toolbar>
  </Collapsible>;
}

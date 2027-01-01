import {ModelTermsLine} from "./ModelTerms";
import {isOpenJutsuAdvanced,isOpenJutsuFlash,openJutsuReferenceIssue,openJutsuSceneGuideIssue} from "../capabilities/openjutsu-advanced";
import {SourceCredit,WorkflowDescription} from "./workflow-info";
import {InstallNotice,type InstallJob} from "./InstallNotice";
import {checkAgain,jobFor,useInstallJob,useShownAtTool} from "./InstallProgress";
import {press} from "./install-words";
import {inputNeed,mayResend,screenSnapshot,sendConfirmed,toolStep,type StepAction} from "./tool-step";
import {Described} from "./Described";
import {isCloudWorker} from "./workspace-drafts";
import {showField,ToolStepSlot} from "./ToolStepSlot";
import {gapFix} from "./canvas/gap-fix";
import {useStartComfy} from "./canvas/start-comfy";
import {useActionProblem,useLatest} from "./action-problem";
import {FieldNote} from "../ds/field-note";
import {useInstallOffer} from "./useInstallOffer";
import {useSendingLabel} from "./send-wait";
import {TeamMediaInput} from "./TeamMediaInput";
import {pictureShapeControls} from "./picture-format";
import {imageReaderName,promptStep} from "./prompt-steps";
import {aboutTime} from "./RunDevelop";
import {describeEndFrameMention,insertReferenceMention,promptPicturesToSlots,promptSlotsToPictures,usesH3Prompt} from "./prompt-reference";
import {addKnownAssetDragType} from "./asset-drag";
import {TrimToFit} from "./TrimToFit";
import {OpenJutsuSourceSettings} from "./OpenJutsuSourceSettings";
import {DEFAULT_MIN_FREE_SHARE} from "../capabilities/hardware";
import {isEffectClips,isObjectSwapWorkflow,isFlashVideoCreate,routeImageToVideoDraft} from "../capabilities/tasks";
import {endFrameFinishPair,isEndFrameVariant} from "./end-frame";
import {videoCamera,videoImagePorts,videoManifest,videoRoute,videoRunBody} from "./video-request";
import {lazy,Suspense,useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import { IconLink, ModelSelect, DurationPicker, acceptsFile, Button, DropStack, SegmentedTabs, UploadPair, useToast, Checkbox, TextField, Collapsible, GenerateButton, Meta, Notice, Panel, PromptField, Params, ParamButton, ReferenceTray, Row, Rule, Thumb, ToggleRow, Dialog, ShimmerText, LinkButton, PresetGrid, PresetCard, HowItWorks, useMediaEditor } from "../ds";
import {readSweepFrames} from "../image/sweep-frames";
import {Gauge,Images,RectangleHorizontal,Sparkles,Volume2,WandSparkles, Maximize2,Workflow} from "lucide-react";
import {countOptions,frameControls} from "../capabilities/frame-controls";
import {VIDEO_REFRAME_ID} from "../capabilities/video-reframe";
import {catalogueTitles} from "./job-queue";
import {PromptEnhanceTools,usePromptExpander} from "./prompt-enhance";
import {fillsBox,useKeptPrompt} from "./prompt-drafts";
import {ToolHero} from "./heroes";
import {ProductionContent} from "./ProductionWorkspace";
import type {CapabilityManifestV2,FinishStepRequest} from "../capabilities/types";
import {ApiError,loadAiText,assetUrl,assetForm,uploadAsset,workspacePath,composerAssets,mergeAssets,type Asset,type Call,type Project,type ReusableElement,type User,type Worker,type Workspace} from "./api";
import {bestWorkerReadiness,composerHyperflowRecoveryWorker,composerReadyWorker,defaultDraft,draftErrors,draftKey,draftPromptForHandoff,h3GeneratedAudio,hyperflowImageHandoff,modelSwitchHandoff,promptOptional,restoreDraft,submissionIntent,TOO_LONG,workerReadiness,type Draft} from "./state";
import {plainProblem,plainReasons,workerBlocker} from "./problems";
import {useSetupLine} from "./use-setup-running";
import {setupRunning} from "./setup-running";
import {showSetup} from "./setup-running";
import {installStatus} from "./install-words";
import {audienceOf,settingsLabel} from "./audience";
import {TeamRuns} from "./TeamLibrary";
import {effectGuide,effectPromptCopy} from "./effect-guides";
import {TeamChoice,modelCardText,type TeamChoiceOption} from "./TeamChoice";
import {assetMatchesPort} from "../capabilities/assets";
import {readExampleFile} from "../ds/example-media";
import {clearMaskForSource,isMaskedEdit,matchingMask} from "./masked-state";
import {MaskHowItWorks} from "./mask-how-it-works";
import {MASK_EDIT_IDEAS} from "./video-mask/edit-ideas";
import {TrackedMaskReview} from "./video-mask/TrackedMaskReview";
import {RegionMaskCreator} from "./video-mask/RegionMaskCreator";
import {beginOperation,finishOperation,invalidateOperation,operationGate,ownsOperation} from "./operation-gate";
import {chooseElementInput,compatibleElementOptions} from "./element-selection";
import {capabilitySurface} from "../capabilities/surfaces";
import {finishRows,offersFinishChoice,planFinish} from "../capabilities/finish-steps";
import {VIDEO_TIERS,currentTier,offersTiers,shapeLabel,shapeOf,shapes,tierById,tierControls,tierNote} from "../capabilities/video-tiers";
import {FinishParams,finishWords,upscaleChoice,useFinishChoice} from "./finish-params";
import {WAN_ANIMATE_MAX_DESIRED_FRAMES} from "../capabilities/motion";
import {reelForManifest,reelForSection,cardLoop} from "./reels";
import {CAMERA_MOVES,cameraMovePose,cameraPoseMove,supportsH3PromptCamera} from "./camera-route";
import {CameraPoseField} from "../ds/CameraMovePicker";
import {VideoLevel} from "./video-level";
import {feedKind,feedScope} from "./media-feed";
import {workflowChoice} from "./model-option";
import {rememberVideoModel} from "./model-choice";
import {REFERENCE_PORTS} from "../capabilities/reference-ports";

const PosePreview=lazy(()=>import("./performance/PosePreview").then(module=>({default:module.PosePreview})));
const MaskCorrectionEditor=lazy(()=>import("./video-mask/MaskCorrectionEditor").then(module=>({default:module.MaskCorrectionEditor})));

type Intent={projectId:string;workerId:string;idempotencyKey:string;capabilityId:string;version:string;routeId:string;inputs:Record<string,string>;elementInputs:Draft["elementInputs"];controls:Draft["controls"];audioPolicy:Draft["audioPolicy"];presetId?:string;consent?:{webcam?:boolean;voice?:boolean};finish?:FinishStepRequest[]};
/** What a tool built on the composer (Enhance video) puts in place of the model picker, and the run it asks for. */
export type ComposerFinish={title:string;subtitle:string;params:ReactNode;request:()=>{capabilityId:string;version:string;controls:Draft["controls"];audioPolicy:Draft["audioPolicy"];finish?:FinishStepRequest[];upscale?:"off"}|undefined};
function readDraft(key:string,m:CapabilityManifestV2):Draft {try{const draft=restoreDraft(m,JSON.parse(localStorage.getItem(key)??"null"));if(draft.cameraMove&&!CAMERA_MOVES.some(move=>move.id===draft.cameraMove))delete draft.cameraMove;return draft;}catch{return defaultDraft(m);}}
/** A picture's width over height, once it has loaded; undefined when it does not load. */
function pictureShape(url:string):Promise<number|undefined>{return new Promise(resolve=>{const picture=new Image();picture.onload=()=>resolve(picture.naturalHeight?picture.naturalWidth/picture.naturalHeight:undefined);picture.onerror=()=>resolve(undefined);picture.src=url;});}
function readIntent(key:string):Intent|null {try{return JSON.parse(sessionStorage.getItem(`${key}:intent`)??"null");}catch{return null;}}
/** When the kept request was made, what the screen showed then, and whether it went to Comfy Cloud. */
function readKept(key:string):{at:number;screen:string;cloud?:boolean}|null {try{return JSON.parse(sessionStorage.getItem(`${key}:intent-at`)??"null");}catch{return null;}}
const mediaLabels:Record<string,string>={start_image:"Start image",end_image:"End image",motion_video:"Motion video",source_video:"Source clip",edit_mask:"Mask"};
const audioLabels:Record<string,string>={preserve:"Preserve source",mute:"Mute",replace:"Replace",mix:"Mix"};
/** A frame size said the way the clip comes out: width × height, e.g. 480 × 848. */
export function resolutionLabel(width:number,height:number){return `${width} × ${height}`;}
/** A row that offers a single option is not a choice; only a real audio decision earns the Audio button. */
export const audioChoice=(manifest:CapabilityManifestV2)=>manifest.audioPolicies.length>1;
/** A size said the way people know it: 0.4/0.9/1.5 megapixels at 16:9 are about 480p/720p/900p; a resolution is its short side. */
export function sizeLabel(id:string,value:unknown){const n=Number(value);if(id==="resolution")return Number.isFinite(n)?`${n}p`:String(value);return n<=0.5?"480p":n<=1?"720p":n<=1.6?"900p":`${n} MP`;}
/** The Advanced dialog holds the settings the panel keeps out of sight. Motion adds its pose text and its negative prompt. */
export function advancedControls(manifest:CapabilityManifestV2,motionRoute:boolean){
  const inline=["width","height","length","seconds","prompt","seed","megapixels","resolution",...frameControls(manifest).ids,...(offersFinishChoice(manifest)?["quality"]:[]),...(isOpenJutsuAdvanced(manifest.id)?["roles"]:[]),...(manifest.controls.some(c=>c.id==="steps"&&c.type==="select"&&c.options?.length)?["steps"]:[])];
  /* A control the app sets itself (`appSet`) is no setting of the person's. */
  return manifest.controls.filter(control=>!control.appSet&&!inline.includes(control.id)&&(motionRoute?control.id==="motion_prompt"||control.id==="negative":control.id!=="motion_prompt"));
}
/** Lip sync is an audio tool, so Create Video leaves it out; a workflow already open stays in its own list. */
export const createVideoCandidate=(manifest:CapabilityManifestV2,_openId?:string)=>capabilitySurface(manifest)==="video-create"&&isFlashVideoCreate(manifest.id);
/** The first sentence of a workflow's description, short enough for one line under its name in the Model list. */
export function firstSentence(text:string){
  const clean=text.trim().replace(/\s+/g," "),end=clean.search(/\.\s/),first=(end>0?clean.slice(0,end):clean).replace(/\.$/,"");
  return first.length>90?`${first.slice(0,87).trimEnd()}…`:first;
}
/** Motion transfer runs at 24 FPS and is exactly as long as the driving clip, up to the 641-frame cap. */
export const MOTION_MAX_CLIP_SECONDS=WAN_ANIMATE_MAX_DESIRED_FRAMES/24;
export function beginReferenceDrop(epoch:{current:number}){const revision=++epoch.current;return {revision,isCurrent:()=>epoch.current===revision};}
export function invalidateReferenceDrop(epoch:{current:number}){epoch.current++;}
export function motionClipNotice(seconds:number|null){
  return seconds!==null&&Number.isFinite(seconds)&&seconds>MOTION_MAX_CLIP_SECONDS?`This clip is too long. Use up to ${Math.floor(MOTION_MAX_CLIP_SECONDS)} seconds.`:null;
}

export function TeamComposer({beforeSend,manifest:chosenManifest,catalogue,onCapability,user,workspace,project,workers,call,canQueue,authorized,onQueued,workflowIds,modelChoice,top,initialInputs,onUseImage,workflowInfo,onWorkerSettings,onModels,onRunLocal,finish,finishPacks,layout}:{/** Changes the inputs right before a new run is sent (Make 3D: the subject cut out on white, canvas/subject.ts). */beforeSend?:(inputs:Record<string,string>)=>Promise<Record<string,string>>;/** Make 3D: the reference panel (header, one reference slot, one detail select, Generate Mesh). Text to 3D: the reference-image step with a 3D header. */layout?:"make3d"|"text3d";workflowInfo?:ReactNode;/** Create Video: the ready finishing packs (manifest `finishStep`) the made clip can run through. */finishPacks?:CapabilityManifestV2[];/** Enhance video: one tool for several finishing packs. The tool names itself, shows its own options instead of the model picker and decides the request: step 1 here, the rest as `finish`. */finish?:ComposerFinish;initialInputs?:Record<string,string>;onUseImage?:(assetId:string)=>void;manifest:CapabilityManifestV2;catalogue:CapabilityManifestV2[];onCapability:(id:string)=>void;user:User;workspace:Workspace;project:Project;workers:Worker[];call:Call;canQueue:boolean;authorized:boolean;onQueued:()=>void;/** Restrict the workflow picker, for a workspace with clearly separated modes. */workflowIds?:string[];modelChoice?:{title:string;subtitle:string;options:TeamChoiceOption[]};/** Shown first in the panel, e.g. the Change page's choice of tool. */top?:ReactNode;/** The place that registers ComfyUI, so a missing worker can be added from here. */onWorkerSettings?:()=>void;/** The models and nodes a workflow needs, so a missing file can be added from here. */onModels?:()=>void;/** The same run on this computer, when the chosen cloud route cannot start. */onRunLocal?:()=>void}){
  /* The end image is optional on Wan 2.2 14B: it is one model for the person, with two graphs behind it. */
  const {manifest,endPair,textDeno}=useMemo(()=>videoManifest(chosenManifest,catalogue),[chosenManifest,catalogue]);
  const key=draftKey(user.id,workspace.id,project.id,manifest.id);
  /* The one person on this PC has Settings; a shared workspace calls it Team settings. */
  const settingsPlace=settingsLabel(audienceOf(user));
  const [draft,setDraft]=useState<Draft>(()=>{const d=readDraft(key,manifest);return initialInputs&&!readIntent(key)?{...d,inputs:{...d.inputs,...initialInputs}}:d;}),[pending,setPending]=useState<Intent|null>(()=>readIntent(key)),[preferredWorkerId,setWorkerId]=useState("");
  const [files,setFiles]=useState<Record<string,File|null>>({}),[assets,setAssets]=useState<Asset[]>([]),[elements,setElements]=useState<ReusableElement[]>([]),[busy,setBusy]=useState(""),[runVersion,setRunVersion]=useState(0),[saved,setSaved]=useState(""),sending=useSendingLabel(busy==="queue");
  const [assetCursor,setAssetCursor]=useState<string|null>(null),[loadingAssets,setLoadingAssets]=useState(false),[assetPageError,setAssetPageError]=useState("");
  const [advancedOpen,setAdvancedOpen]=useState(false);
  /* A press that failed is said above Generate (or at its field), with the same press again. A failed upload is said at
     its slot; a run that could not be confirmed stays a calm state with Send again. */
  const problems=useActionProblem(),[slotErrors,setSlotErrors]=useState<Record<string,string>>({}),[unconfirmed,setUnconfirmed]=useState(""),[reload,setReload]=useState(0),[asked,setAsked]=useState(false);
  const readAgain=()=>{problems.clear();setReload(value=>value+1);};
  const slotError=(role:string,raw:string)=>setSlotErrors(old=>({...old,[role]:raw}));
  /* Make 3D: files dragged over the panel show the Front slot's stack. A counter keeps enter and leave of child elements in step. */
  const [filesOver,setFilesOver]=useState(false),dragDepth=useRef(0);
  const fileDragEnter=(event:{dataTransfer:DataTransfer})=>{if(!Array.from(event.dataTransfer.types).includes("Files"))return;dragDepth.current+=1;setFilesOver(true);};
  const fileDragLeave=()=>{dragDepth.current=Math.max(0,dragDepth.current-1);if(!dragDepth.current)setFilesOver(false);};
  const fileDrop=()=>{dragDepth.current=0;setFilesOver(false);};
  /* The prompt starts switched off only when the workflow already has its subject, and on as soon as
     the draft carries words of the user's own (a typed request, a restored draft). */
  const promptArea=useRef<HTMLTextAreaElement>(null);
  const [promptOn,setPromptOn]=useState(()=>!promptOptional(manifest)||String(draft.controls.prompt??"")!==String(defaultDraft(manifest).controls.prompt??""));
  const [trimInput,setTrimInput]=useState<{role:string;assetId:string}|null>(null);
  const cameraMove=draft.cameraMove??"";
  const [requirements,setRequirements]=useState<{state:string;missing:string[];instructions:string}|null>(null);
  const [drivingSeconds,setDrivingSeconds]=useState<number|null>(null);
  const starter=useStartComfy(call,workspace.id,workers),starting=!!starter.starting,[checkingWorker,setCheckingWorker]=useState(false),mounted=useRef(true),referenceDropEpoch=useRef(0);
  const recoveryAttempt=useRef<string|null>(null);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;referenceDropEpoch.current++;};},[]);

  const assetEpoch=useRef(0),loadingAssetsRef=useRef(false),uploadGate=useRef(operationGate());
  const masked=isMaskedEdit(manifest),contract=manifest.mediaContract;
  const [maskMethod,setMaskMethod]=useState<"track"|"upload">("track");
  const [trackingBusy,setTrackingBusy]=useState(false),[correctionBusy,setCorrectionBusy]=useState(false);
  const closeAdvanced=useCallback(()=>setAdvancedOpen(false),[]);
  useEffect(()=>{try{localStorage.setItem(key,JSON.stringify(draft));}catch{problems.fail("Your draft was not saved","This browser would not keep it. Your words stay while this page is open.");}},[key,draft]);
  /* A picture or clip sent here from the full view arrives as a new draft; an open composer takes it at once. */
  useEffect(()=>{const take=(event:Event)=>{if((event as CustomEvent<string>).detail===key)setDraft(readDraft(key,manifest));};addEventListener("cf-draft-preset",take);return()=>removeEventListener("cf-draft-preset",take);},[key,manifest]);
  const selectedIds=JSON.stringify(Object.values(draft.inputs).sort());
  useEffect(()=>{if(!authorized)return;const current=++assetEpoch.current;setAssetCursor(null);setAssetPageError("");void composerAssets(call,workspace.id,project.id,JSON.parse(selectedIds) as string[]).then(page=>{if(current===assetEpoch.current){setAssets(page.items);setAssetCursor(page.nextCursor);}}).catch(e=>{if(current===assetEpoch.current)problems.fail("Your files could not be read",(e as Error).message,readAgain);});return()=>{assetEpoch.current++;};},[call,workspace.id,project.id,authorized,selectedIds,reload]);
  async function moreAssets(){
    if(!assetCursor||loadingAssetsRef.current)return;
    const epoch=assetEpoch.current;loadingAssetsRef.current=true;setLoadingAssets(true);setAssetPageError("");
    try{const page=await call<import("./api").AssetPage>(workspacePath(workspace.id,`assets?projectId=${encodeURIComponent(project.id)}&cursor=${encodeURIComponent(assetCursor)}`));if(epoch===assetEpoch.current){setAssets(old=>mergeAssets(old,page.items));setAssetCursor(page.nextCursor);}}
    catch(e){if(epoch===assetEpoch.current)setAssetPageError("Could not load more files. Try again.");}
    finally{loadingAssetsRef.current=false;setLoadingAssets(false);}
  }
  useEffect(()=>{if(!authorized){setElements([]);return;}let current=true;void call<ReusableElement[]>(workspacePath(workspace.id,`elements?projectId=${encodeURIComponent(project.id)}`)).then(value=>{if(current)setElements(value);}).catch(e=>{if(current)problems.fail("Your saved characters could not be read",(e as Error).message,readAgain);});return()=>{current=false;};},[call,workspace.id,project.id,authorized,reload]);
  useEffect(()=>{if(authorized)return;invalidateOperation(uploadGate.current);setBusy("");},[authorized,workspace.id,project.id,manifest.id]);
  useEffect(()=>{if(!authorized||!masked)return;let current=true;setRequirements(null);void call<{state:string;missing:string[];instructions:string}>(workspacePath(workspace.id,"masked-edit-requirements")).then(value=>{if(current)setRequirements(value);}).catch(e=>{if(current)problems.fail("The video tools could not be checked",(e as Error).message,readAgain);});return()=>{current=false;};},[authorized,masked,call,workspace.id,reload]);
  const {combinedVideoReferences,renderEndPair,usesTextFinish,textFinish,executionManifest}=videoRoute(manifest,catalogue,endPair,textDeno,draft);
  const workerId=composerReadyWorker(executionManifest,workers,draft.presetId,preferredWorkerId);
  const worker=workers.find(w=>w.id===workerId);
  const readiness=worker?workerReadiness(executionManifest,worker,undefined,draft.presetId):bestWorkerReadiness(executionManifest,workers,undefined,draft.presetId);
  /* The catalogue shows this in an info popover; the screen where a run is queued should say it outright. */
  const workerHardware=worker?.inventory?.hardware,ramTotal=workerHardware?.ramTotal??0,ramFree=workerHardware?.ramFree??null,memoryTight=ramFree!==null&&ramTotal>0&&ramFree/ramTotal<=(workerHardware?.minFreeShare??DEFAULT_MIN_FREE_SHARE);
  const missing=manifest.inputs.filter(port=>port.required&&!draft.inputs[port.id]&&!draft.elementInputs[port.id]);
  const ready=readiness?.state==="ready"&&manifest.coverage.local==="implemented"&&(!masked||requirements?.state==="ready");
  /* A stopped ComfyUI is the usual reason a model cannot run here. The screen stays open, names it and
     starts it, then waits for the worker to answer so nobody reloads (rule 36). */
  const hyperflowRecovery=worker?undefined:composerHyperflowRecoveryWorker(executionManifest,workers,draft.presetId);
  /* The same choice as on a canvas block (canvas/gap-fix.ts): the ComfyUI that is off, never one already running. */
  const gap=worker||hyperflowRecovery?null:gapFix(executionManifest,workers),sleeping=worker?undefined:hyperflowRecovery??(gap&&"worker" in gap?gap.worker:undefined);
  /* One cause, said once, in the problem bar, carrying the one action that clears it (rules 36, 42).
     The Generate button does not repeat it: its footer line covers this draft only. */
  /* Install: on this computer, CreativeField fetches the missing model files and node packs itself
     (server/model-install.ts). The plan gives the size for the button; the job is followed while it runs. */
  const mayInstall=!!user.localSingleUser&&!user.guest&&workspace.role==="admin";
  const installWorker=mayInstall?(worker??workers.find(w=>w.enabled&&w.inventory?.online&&/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(w.origin))):undefined;
  /* The job is followed by the shared hook (InstallProgress.tsx); finished, the ComfyUI that got the files is checked again. */
  const {job:installJob,setJob:setInstallJob,stop:stopInstall}=useInstallJob(call,workspace.id,mayInstall,()=>onQueued());
  const install=useInstallOffer({call,workspaceId:workspace.id,workerId:installWorker?.id,capabilityId:executionManifest.id,needsFiles:!!readiness.missing?.length&&readiness.state!=="ready",missing:readiness.missing?.length,job:installJob});
  /* A card's button needs a ComfyUI to install into; a running download or restart is followed without one. */
  const found=jobFor(installJob,executionManifest.id,installWorker?.id),installing=installWorker||found?.state==="installing"||found?.state==="restarting"?found:undefined;
  /* Said at the button that was pressed. */
  const [installFailure,setInstallFailure]=useState("");
  useEffect(()=>{setInstallFailure("");setJustChecked(false);},[executionManifest.id]);
  const installSent=useRef(false),[sendingInstall,setSendingInstall]=useState(false);
  async function startInstall(){
    if(!installWorker||installSent.current)return;
    installSent.current=true;setSendingInstall(true);setInstallFailure("");
    setInstallFailure(await press(async()=>setInstallJob(await call<InstallJob>(workspacePath(workspace.id,"install"),"POST",{capabilityId:executionManifest.id,workerId:installWorker.id}))));
    installSent.current=false;setSendingInstall(false);
  }
  /* A ComfyUI that is switched off in Settings is none: the way on is Connect. */
  const usable=workers.filter(w=>w.enabled),onlyCloud=usable.length>0&&usable.every(isCloudWorker);
  useSetupLine();
  const blocker=workerBlocker({worker,workers:usable,readiness,offlineWorker:sleeping,starting,settings:settingsPlace,canRunLocal:!!onRunLocal,guest:!!user.guest,install:install.offer});
  /* On Comfy Cloud the screen has no local ComfyUI in its list, so it asks whether one could run the tool. */
  const askLocal=onlyCloud&&!!onRunLocal&&(blocker?.cause==="missing-files"||blocker?.cause==="incompatible"),[localCan,setLocalCan]=useState(false);
  useEffect(()=>{setLocalCan(false);if(!askLocal)return;let current=true;void call<Worker[]>(workspacePath(workspace.id,"workers")).then(list=>{if(current)setLocalCan(list.some(w=>w.enabled&&!isCloudWorker(w)&&!["incompatible","unsupported","credentials_required"].includes(workerReadiness(executionManifest,w).state)));},()=>{});return()=>{current=false;};},[askLocal,executionManifest.id,workspace.id]);
  async function startComfy(target=sleeping){if(!target)return;await starter.start(target.id);onQueued();}
  useEffect(()=>{
    if(worker){recoveryAttempt.current=null;return;}
    if(!authorized||!user.localSingleUser||user.guest||workspace.role!=="admin"||!hyperflowRecovery||starting||recoveryAttempt.current===hyperflowRecovery.id)return;
    recoveryAttempt.current=hyperflowRecovery.id;
    void startComfy(hyperflowRecovery);
  },[worker,authorized,user.localSingleUser,user.guest,workspace.role,hyperflowRecovery,starting]);
  /* The server stopped sending runs to it after failed ones (worker-breaker.ts): it runs, so it is not "offline". */
  const held=worker?undefined:sleeping??usable.find(w=>w.breaker?.state==="broken"),paused=held?.breaker?.state==="broken"?held:undefined;
  /* A check that leaves the same button standing says that it ran. */
  const [justChecked,setJustChecked]=useState(false);
  async function checkWorker(){
    const target=sleeping??paused,asked=target?[target]:usable;
    if(!asked.length||workspace.role!=="admin"){onQueued();return;}
    setCheckingWorker(true);setJustChecked(false);
    const failure=await press(()=>Promise.all(asked.map(one=>call(workspacePath(workspace.id,`workers/${one.id}/probe`),"POST"))));
    if(mounted.current){setInstallFailure(failure);setJustChecked(!failure);onQueued();setCheckingWorker(false);}
  }
  /* The cause clears on its own: the screen rechecks when it comes back into view, with no reload. */
  useEffect(()=>{
    if(!blocker||starting)return;
    const recheck=()=>{if(document.visibilityState!=="hidden")onQueued();};
    addEventListener("focus",recheck);document.addEventListener("visibilitychange",recheck);
    return()=>{removeEventListener("focus",recheck);document.removeEventListener("visibilitychange",recheck);};
  },[blocker?.title,starting,onQueued]);
  /** The press on the button that stands in Generate's place (tool-step.ts). */
  function runStep(action:StepAction){
    if(action==="install")void startInstall();
    else if(action==="start")void startComfy(sleeping??worker);
    /* A screen with no way to the settings (3D, Change) still opens the setup itself, never Models (user 2026-12-27). */
    else if(action==="connect")(onWorkerSettings??showSetup)();
    else if(action==="sign-in"||action==="settings"){if(onWorkerSettings)onWorkerSettings();else location.hash="catalogue";}
    else if(action==="models"){if(onModels)onModels();else location.hash="catalogue";}
    else if(action==="local")onRunLocal?.();
    else if(action==="setup")showSetup();
    else void checkWorker();
  }
  const unresolved=manifest.inputs.filter(p=>draft.inputs[p.id]&&!assets.some(a=>a.id===draft.inputs[p.id]&&assetMatchesPort(a,p)));
  const unresolvedElements=manifest.inputs.filter(port=>{const binding=draft.elementInputs[port.id];if(!binding)return false;const element=elements.find(item=>item.id===binding.elementId),asset=element?.assets.find(item=>item.id===binding.assetId);return !asset||!assetMatchesPort(asset,port);});
  const source=contract?assets.find(a=>a.id===draft.inputs[contract.sourceInput]):undefined;
  const {cameraRoute}=videoCamera(manifest,draft);
  const motionRoute=manifest.category==="motion"&&manifest.inputs.some(port=>port.id==="motion_video");
  const drivingClip=motionRoute&&!files.motion_video?assets.find(asset=>asset.id===draft.inputs.motion_video&&asset.project_id===project.id&&asset.media_type==="video"):undefined;
  /* The result is exactly as long as the driving clip, so read its length before queueing. */
  const drivingClipId=drivingClip?.id;
  useEffect(()=>{
    setDrivingSeconds(null);
    if(!drivingClipId)return;
    let alive=true;
    const video=document.createElement("video");video.preload="metadata";video.muted=true;
    const read=()=>{if(alive)setDrivingSeconds(Number.isFinite(video.duration)?video.duration:null);};
    video.addEventListener("loadedmetadata",read);
    video.src=assetUrl(workspace.id,drivingClipId);video.load();
    return()=>{alive=false;video.removeEventListener("loadedmetadata",read);video.removeAttribute("src");video.load();};
  },[drivingClipId,workspace.id]);
  const motionNotice=motionRoute?motionClipNotice(drivingSeconds):null;
  const poseBinding=drivingClip?.sha256&&workerId?{userId:user.id,workspaceId:workspace.id,projectId:project.id,workerId,sourceAssetId:drivingClip.id,sourceSha256:drivingClip.sha256}:undefined;
  const webcamSelected=!!assets.find(asset=>asset.id===draft.inputs.motion_video)?.name.startsWith("webcam-take-");
  const selectedMask=contract?assets.find(a=>a.id===draft.inputs[contract.maskInput]):undefined;
  const maskCreator=masked?catalogue.find(item=>item.id==="sam31-video-mask"&&item.coverage.local==="implemented"):undefined;
  const trackingReady=!!maskCreator&&workers.some(candidate=>workerReadiness(maskCreator,candidate).state==="ready");
  const useTracking=trackingReady&&maskMethod==="track";
  const invalidMask=masked&&!!selectedMask&&!matchingMask(selectedMask,source,project.id,manifest);
  const openJutsuFlash=isOpenJutsuFlash(manifest.id);
  const openJutsuClip=isOpenJutsuAdvanced(manifest.id)?assets.find(asset=>asset.id===draft.inputs.source_video):undefined;
  const referencePorts=manifest.inputs.filter(port=>port.type==="image"&&/reference/i.test(port.id));
  const referenceTarget=!referencePorts.length&&manifest.referenceSibling?catalogue.find(m=>m.id===manifest.referenceSibling&&m.coverage.local==="implemented"):undefined;
  const referenceTargetCount=referenceTarget?.inputs.filter(port=>port.type==="image"&&/reference/i.test(port.id)).length??0;
  const openReferencePorts=referencePorts.filter(port=>!draft.inputs[port.id]&&!draft.elementInputs[port.id]),emptyReference=openReferencePorts.find(port=>files[port.id])??openReferencePorts[0];
  const {sceneGuide,imagePorts}=videoImagePorts(manifest);
  const sceneGuideSelected=!!sceneGuide&&!!(draft.inputs[sceneGuide.id]||draft.elementInputs[sceneGuide.id]);
  const referenceIssue=openJutsuFlash?openJutsuReferenceIssue(
    referencePorts.map(port=>!!(draft.inputs[port.id]||draft.elementInputs[port.id])),
    String(draft.controls.prompt??""),
  ):undefined;
  const sceneGuideIssue=sceneGuideSelected?openJutsuSceneGuideIssue(referencePorts.length-openReferencePorts.length):undefined;
  /* "@..." files belong to the optional pictures that switch to another tool: a failed one does not hold this run. */
  const waitingFiles=Object.entries(files).filter(([id,file])=>file&&!id.startsWith("@")).map(([id])=>({id,said:!!slotErrors[id]}));
  const errors=[...draftErrors(manifest,draft),...(referenceIssue?[referenceIssue]:[]),...(sceneGuideIssue?[sceneGuideIssue]:[]),...unresolved.map(p=>`${p.label}: select available shared ${p.type} media.`),...unresolvedElements.map(p=>`${p.label}: select an available compatible Element asset.`),...(invalidMask?["The selected mask was not validated for this exact source video."]:[]),...(waitingFiles.length?["Upload the chosen media before queueing."]:[])],valid=missing.length===0&&errors.length===0&&!motionNotice;
  const locked=!!pending||!canQueue||!!busy||trackingBusy||correctionBusy;
  useEffect(()=>{if(locked)setAdvancedOpen(false);},[locked]);
  /* @N: compact picture reference badges in order (@1, @2, ...); compilers still accept @Image N too. */
  const mentionLabels=imagePorts.map((_,index)=>`@${index+1}`);
  function mentionImage(portId:string){if(locked)return;const index=imagePorts.findIndex(port=>port.id===portId);if(index<0)return;const label=manifest.id==="hyperflow-h3-flash-i2v"&&portId==="end_image"?"the end frame":mentionLabels[index];const area=promptArea.current,value=String(draft.controls.prompt??""),inserted=insertReferenceMention(value,area?.selectionStart??value.length,area?.selectionEnd??value.length,label);setPromptOn(true);changeControl("prompt",inserted.value);requestAnimationFrame(()=>{promptArea.current?.focus();promptArea.current?.setSelectionRange(inserted.caret,inserted.caret);});}
  function changeControl(id:string,value:string|number|boolean){if(locked)return;if(id==="prompt")keptPrompt.keep(String(value));setDraft(d=>({...d,controls:{...d.controls,[id]:value}}));}
  function choosePreset(id:string){if(locked)return;setDraft(d=>({...d,presetId:d.presetId===id?undefined:id}));}
  /* A picture can switch to the matching image-to-video workflow. */
  async function startWith(target:CapabilityManifestV2,port:string,file:File){
    if(locked)return;const at=`@${port}`;setBusy("upload");slotError(at,"");setFiles(old=>({...old,[at]:null}));
    try{
      const asset=await uploadAsset(call,workspace.id,project.id,file);
      await startWithAsset(target,port,asset.id);
    }catch(e){setFiles(old=>({...old,[at]:file}));slotError(at,(e as Error).message);}finally{setBusy("");}
  }
  async function startWithAsset(target:CapabilityManifestV2,port:string,assetId:string){
    if(locked)return;
    const nextKey=draftKey(user.id,workspace.id,project.id,target.id),next=hyperflowImageHandoff(manifest,target,draft,readDraft(nextKey,target));
    /* Pictures already chosen (start, end) come along when the target has the same slot (reference hand-off). */
    for(const input of target.inputs)if(draft.inputs[input.id]&&!next.inputs[input.id])next.inputs[input.id]=draft.inputs[input.id];
    next.inputs[port]=assetId;
    // The video takes the start picture's shape, as when a picture is set on picture to video itself (followPicture).
    const shape=port==="start_image"?await pictureShape(assetUrl(workspace.id,assetId)):undefined,patch=shape?pictureShapeControls(target,next.controls,shape):undefined;
    if(patch)Object.assign(next.controls,patch);
    if(supportsH3PromptCamera(manifest)&&supportsH3PromptCamera(target)){next.cameraMove=draft.cameraMove;next.cameraPose=draft.cameraPose;}
    if(target.controls.some(control=>control.id==="prompt"))next.controls.prompt=draftPromptForHandoff(manifest,draft,promptOn);
    localStorage.setItem(nextKey,JSON.stringify(next));onCapability(target.id);
  }
  async function upload(role:string,chosen?:File,isCurrent:()=>boolean=()=>true){const file=chosen??files[role];if(!file)return false;const sourceId=contract&&role===contract.maskInput?draft.inputs[contract.sourceInput]:undefined;if(contract&&role===contract.maskInput&&!sourceId){slotError(role,"Add the source clip first, then the mask.");return false;}const current=beginOperation(uploadGate.current,role);setBusy(role);slotError(role,"");try{const asset=sourceId?await call<Asset>(workspacePath(workspace.id,`assets/${sourceId}/mask-sequence`),"POST",assetForm(file),{timeoutMs:180000}):await uploadAsset(call,workspace.id,project.id,file);if(!ownsOperation(uploadGate.current,current)||!isCurrent())return false;setAssets(a=>[asset,...a]);setDraft(d=>({...d,inputs:{...d.inputs,[role]:asset.id}}));followPicture(role,asset.id);setFiles(f=>({...f,[role]:null}));return true;}catch(e){if(ownsOperation(uploadGate.current,current)&&isCurrent()){setFiles(f=>({...f,[role]:file}));slotError(role,(e as Error).message);}return false;}finally{if(finishOperation(uploadGate.current,current))setBusy("");}}
  function saveIntent(value:Intent|null){setPending(value);try{if(!value){sessionStorage.removeItem(`${key}:intent`);sessionStorage.removeItem(`${key}:intent-at`);}else{if(!pending)sessionStorage.setItem(`${key}:intent-at`,JSON.stringify({at:Date.now(),screen:screenSnapshot(draft),cloud:workers.some(w=>w.id===value.workerId&&isCloudWorker(w))}));sessionStorage.setItem(`${key}:intent`,JSON.stringify(value));}}catch{problems.fail("This start is only followed on this page","This browser would not keep it. Keep the page open until the run shows.");}}
  const boxAtSend=useRef<string>();
  async function queue(){
    if(!canQueue||busy||(!pending&&(!ready||!valid)))return;
    if(!pending&&manifest.id==="hyperflow-h3-flash-i2v"&&draft.inputs.end_image&&!combinedVideoReferences&&(draft.controls.quality??"upscale")!=="normal"&&renderEndPair?.id!=="hyperflow-h3-flash-flf2v-deno"){problems.fail("This was not started","Upscale does not work with a start and an end picture here. Choose Normal as the finish.");return;}
    if(!pending&&usesTextFinish&&!textFinish){problems.fail("This was not started","Upscale does not work here. Choose Normal as the finish.");return;}
    setBusy("queue");problems.clear();setUnconfirmed("");setSaved("");
    const consent={...(webcamSelected?{webcam:true}:{})};
    /* Every new request gets a fresh seed; a retried pending intent keeps the seed it was saved with. */
    const nextSeed=seed&&!pending?Math.floor(Math.random()*2147483647):undefined;
    if(seed&&nextSeed!==undefined)setDraft(d=>({...d,controls:{...d.controls,[seed.id]:nextSeed}}));
    const finishRequest=!pending&&finish?finish.request():undefined;
    if(finish&&!pending&&!finishRequest){setBusy("");problems.fail("This was not started","Choose at least one step.");return;}
    let sendInputs=draft.inputs;try{if(!pending&&beforeSend)sendInputs=await beforeSend(draft.inputs);}catch(e){setBusy("");problems.fail("This was not started",(e as Error).message,()=>generateNow());return;}
    const intent=pending??(finishRequest?submissionIntent({projectId:project.id,workerId,capabilityId:finishRequest.capabilityId,version:finishRequest.version,routeId:"local",inputs:sendInputs,elementInputs:draft.elementInputs,controls:finishRequest.controls,audioPolicy:finishRequest.audioPolicy,...(finishRequest.finish?.length?{finish:finishRequest.finish}:{}),...(finishRequest.upscale?{upscale:finishRequest.upscale}:{})}):undefined)??submissionIntent(videoRunBody({chosen:chosenManifest,catalogue,draft:{...draft,inputs:sendInputs},projectId:project.id,workerId,promptOn,seed:nextSeed,consent,finish:afterSteps.map(({capabilityId,controls})=>({capabilityId,controls})),...upscaleChoice(afterRows,afterSteps)}));
    /* A press is the one send: no second round starts by itself after it. */
    checked.current=true;
    saveIntent(intent);
    /* What stood in the box, not what the run made of it; a request kept from an earlier visit only has the latter. */
    if(!pending)boxAtSend.current=draftPromptForHandoff(manifest,draft,promptOn);
    const refused=(e:unknown)=>e instanceof ApiError&&e.status>=400&&e.status<500&&e.status!==409;
    /* A 401 was refused; only an earlier send that got no answer may still have started. */
    let lost=!!pending;
    try{await sendConfirmed(()=>call<{id:string}>(workspacePath(workspace.id,"runs"),"POST",intent).catch(e=>{if(!refused(e))lost=true;throw e;}),refused);saveIntent(null);keptPrompt.sent(boxAtSend.current??String(intent.controls.prompt??""));setSaved(`Started · ${new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}`);setRunVersion(v=>v+1);onQueued();}
    catch(e){
      const signedOut=e instanceof ApiError&&e.status===401;
      if(refused(e)&&!(signedOut&&lost)){saveIntent(null);problems.fail("This was not started",signedOut?"You were signed out. Sign in again, then try again.":(e as Error).message,()=>generateNow());}
      else{setUnconfirmed((e as Error).message);if(signedOut)problems.fail("Not sent again","You were signed out. Sign in again, then send again.");}
    }
    finally{setBusy("");}
  }
  /* Try again on a card presses what stands on the screen now, so a kept request goes out under its own key. */
  const queueNow=useLatest(queue);
  /* A request kept from an earlier visit goes out by itself only when that is free and unsurprising (mayResend). */
  const checked=useRef(false),pendingCloud=!!pending&&(!!readKept(key)?.cloud||workers.some(w=>w.id===pending.workerId&&isCloudWorker(w))),paid=pendingCloud||manifest.routes.some(route=>route.execution==="comfy_partner");
  useEffect(()=>{if(checked.current||!pending||!canQueue||!authorized||busy||!workers.length)return;checked.current=true;
    const free=!paid&&pending.routeId==="local"&&workers.some(w=>w.id===pending.workerId);
    if(mayResend({free,kept:readKept(key),screen:screenSnapshot(draft)}))void queueNow();},[!!pending,canQueue,authorized,busy,workers.length]);
  const pendingWords=String(pending?.controls.prompt??"").trim();
  const resolutions=Object.entries(manifest.resolutions??{}),selectedResolution=resolutions.find(([,s])=>s.width===draft.controls.width&&s.height===draft.controls.height)?.[0]??"";
  const surface=capabilitySurface(manifest);
  /* Create Video: the Enhance rows run on the clip this run makes. A model with its own upscale finish
     (a `quality` control) keeps it, so its Upscale row stays out. */
  const madeFinish=!finish&&surface==="video-create"&&finishPacks?.length?finishPacks:undefined;
  const afterRows=useMemo(()=>madeFinish?finishRows(madeFinish).filter(row=>row.step!=="upscale"||!manifest.controls.some(control=>control.id==="quality")):[],[madeFinish,manifest]);
  const [afterChoice,setAfterChoice]=useFinishChoice(`comfyfield:create-finish:${user.id}`,()=>({}));
  const afterSteps=useMemo(()=>madeFinish?planFinish(afterChoice,madeFinish).filter(step=>afterRows.some(row=>row.step===step.step)):[],[afterChoice,madeFinish,afterRows]);
  /* An effect screen explains the chosen effect in the panel itself: what it does and what it needs. */
  const guide=effectGuide(manifest.id),promptCopy=isObjectSwapWorkflow(manifest.id)?{label:"What to change",placeholder:"Name one thing in the clip, for example the jacket"}:isEffectClips(manifest.id)?undefined:effectPromptCopy(guide);
  const candidates=useMemo(()=>catalogue.filter(m=>m.coverage.local==="implemented"&&(workflowIds?workflowIds.includes(m.id):surface==="motion"?capabilitySurface(m)==="motion":surface==="video-edit"?isMaskedEdit(m):surface==="video-enhance"?capabilitySurface(m)==="video-enhance"&&(!m.finishStep||m.id===manifest.id):surface==="video-effect"?capabilitySurface(m)==="video-effect":createVideoCandidate(m,manifest.id)&&(m.id===manifest.id||!isEndFrameVariant(m.id)))),[catalogue,surface,workflowIds,manifest.id]);
  const createSurface=createVideoCandidate(manifest,manifest.id)||masked;
  const keptPrompt=useKeptPrompt(call,createSurface&&!masked&&canQueue?{workspaceId:workspace.id,projectId:project.id,place:"video"}:undefined,manifest.id,prompt=>{
    if(!fillsBox(draft.controls.prompt,defaultDraft(manifest).controls.prompt))return;
    setPromptOn(true);setDraft(d=>({...d,controls:{...d.controls,prompt}}));
  });
  const imageTarget=createSurface&&!masked&&!manifest.inputs.some(port=>port.type==="image")?routeImageToVideoDraft(candidates.filter(m=>workers.some(w=>workerReadiness(m,w).state==="ready")),candidates)?.pack:undefined;
  function changeModel(id:string){
    const picked=catalogue.find(item=>item.id===id),target=picked&&videoManifest(picked,catalogue).manifest;   // as its screen shows it (H3 text's 2K)
    if(target&&target.id!==manifest.id){
      // The prompt, length, quality tier, shape, sound and camera move go along; the new model's saved values fill the rest.
      try{const targetKey=draftKey(user.id,workspace.id,project.id,target.id),next=modelSwitchHandoff(manifest,target,draft,readDraft(targetKey,target),promptOn);if(supportsH3PromptCamera(manifest)&&supportsH3PromptCamera(target)){next.cameraMove=draft.cameraMove;next.cameraPose=draft.cameraPose;}localStorage.setItem(targetKey,JSON.stringify(next));}catch{problems.fail("The model was not changed","This browser could not keep your settings.",()=>changeModel(id));return;}
    }
    rememberVideoModel(catalogue,id);onCapability(id);
  }
  const availableWorkflows=candidates.map(m=>({m,r:bestWorkerReadiness(m,workers)}));
  const workflowOptions:TeamChoiceOption[]=availableWorkflows.map(({m,r})=>({...workflowChoice(m),status:!r||r.state==="offline"?"offline":r.state==="ready"?"ready":r.state==="download_required"?"missing":"incompatible",detail:r?.state==="ready"?undefined:!r&&setupRunning()||plainReasons(r?.reasons??[],{settings:settingsPlace})||(setupRunning()??`Connect ComfyUI in ${settingsPlace} before queueing.`)}));
  const length=manifest.controls.find(c=>c.id==="length"),seed=manifest.controls.find(c=>c.id==="seed");
  /* Output size sits next to Duration: megapixels (MiniMax H3 templates) or a short-side resolution (OpenJutsu). */
  /* Length in seconds: "length", or OpenJutsu's clip "seconds". */
  const frame=frameControls(manifest),lengthControl=frame.length,aspect=frame.aspect,count=frame.count;
  const lengthLabel=(value:number)=>manifest.id==="h3-effects"?`${Number((value/24).toFixed(1))}s`:`${value}s`;
  const lengthOptions=lengthControl?.options?.length?lengthControl.options.map(value=>({value:Number(value),label:lengthLabel(Number(value))})):Array.from({length:Math.floor((lengthControl?.max??10)-(lengthControl?.min??1))+1},(_,i)=>{const value=(lengthControl?.min??1)+i;return {value,label:`${value} ${value===1?"second":"seconds"}`};});
  const size=frame.size;
  const finishLabels={normal:"Normal",upscale:"Upscale","hd-upscale":"HD upscale","hd-1080":"1080p",detail:"Detail upscale"};
  const finishOptions=Object.entries(finishLabels).filter(([value])=>{
    if(value==="normal")return true;
    /* Detail upscale (sharp faces and logos, about 100 s more) only where the manifest offers it, and not with an end picture. */
    if(value==="detail")return !draft.inputs.end_image&&!!manifest.controls.find(control=>control.id==="quality")?.options?.includes(value);
    if(manifest.id==="hyperflow-h3-flash-t2v")return textDeno?.controls.some(control=>control.id==="quality"&&control.options?.includes(value));
    return combinedVideoReferences||!draft.inputs.end_image||endFrameFinishPair(manifest,endPair,catalogue,"upscale")?.id==="hyperflow-h3-flash-flf2v-deno";
  }).map(([value,label])=>({value,label}));
  const finishValue=String(draft.controls.quality??"upscale");
  /* A newly chosen start picture sets the format once; a format picked afterwards, or restored by Recreate, stays. */
  /* The output takes the start picture's shape: an aspect control picks the nearest format; named sizes (HyperFlow) pick
     the nearest size of the current tier, so a 16:9 still is not rendered portrait by the default size. */
  function followPicture(role:string,id:string){if(role!=="start_image"||!id)return;void pictureShape(assetUrl(workspace.id,id)).then(shape=>{if(shape)setDraft(d=>{if(d.inputs[role]!==id)return d;const patch=pictureShapeControls(manifest,d.controls,shape);return patch?{...d,controls:{...d.controls,...patch}}:d;});});}
  function setInput(role:string,id:string){followPicture(role,id);if(contract&&role===contract.sourceInput)invalidateOperation(uploadGate.current);setDraft(d=>{let inputs={...d.inputs},elementInputs={...d.elementInputs};if(contract&&role===contract.sourceInput)inputs=clearMaskForSource(inputs,manifest);if(id){inputs[role]=id;delete elementInputs[role];}else delete inputs[role];return {...d,inputs,elementInputs};});if(contract&&role===contract.sourceInput){setFiles(f=>({...f,[contract.maskInput]:null}));setBusy("");}}
  async function dropReferenceAsset(port:(typeof manifest.inputs)[number],id:string){
    const turn=beginReferenceDrop(referenceDropEpoch);problems.clear();
    try{
      const asset=assets.find(item=>item.id===id)??await call<Asset>(workspacePath(workspace.id,`assets/${encodeURIComponent(id)}`));
      if(!turn.isCurrent())return;
      if(asset.project_id!==project.id||!assetMatchesPort(asset,port))throw new Error("Choose a compatible image from this project.");
      setAssets(old=>mergeAssets([asset],old));invalidateReferenceDrop(referenceDropEpoch);setInput(port.id,asset.id);
    }catch(e){if(turn.isCurrent())problems.fail("That picture was not added",(e as Error).message,()=>void dropReferenceAsset(port,id));}
  }
  function dropReferenceExample(port:(typeof manifest.inputs)[number],path:string){
    const turn=beginReferenceDrop(referenceDropEpoch);slotError(port.id,"");
    void readExampleFile(path,"image/png,image/jpeg,image/webp").then(file=>{if(turn.isCurrent())void upload(port.id,file,turn.isCurrent).then(used=>{if(used&&turn.isCurrent()){invalidateReferenceDrop(referenceDropEpoch);}});}).catch(e=>{if(turn.isCurrent())slotError(port.id,(e as Error).message);});
  }
  function dropReferenceFiles(ports:(typeof manifest.inputs),files:File[]){
    const selected=files.slice(0,ports.length),accepted="image/png,image/jpeg,image/webp";
    if(!selected.length)return;
    if(selected.some(file=>!acceptsFile(accepted,file))){slotError(ports[0].id,"Choose PNG, JPEG or WebP pictures.");return;}
    const turn=beginReferenceDrop(referenceDropEpoch);slotError(ports[0].id,"");
    void(async()=>{for(let index=0;index<selected.length&&turn.isCurrent();index++){if(!await upload(ports[index].id,selected[index],turn.isCurrent))return;}if(turn.isCurrent()){invalidateReferenceDrop(referenceDropEpoch);}})();
  }
  function setElementInput(role:string,value:string){setDraft(d=>chooseElementInput(d,role,value));setFiles(f=>({...f,[role]:null}));}
  /* What the prompt writer is doing, as one shimmering word in its button, then "Done" for a moment. */
  const [promptLabel,setPromptLabel]=useState<{text:string;done?:boolean}>();
  /* The text the writer replaced, kept so one click brings it back; dropped once the prompt is edited. */
  const [promptUndo,setPromptUndo]=useState<{before:string;after:string}>();
  const [promptProblem,setPromptProblem]=useState<{text:string;settings:boolean}>();
  /* How long a run with these settings usually takes here, from earlier finished runs. */
  const [usual,setUsual]=useState<string>();
  /* The steps on the made clip (Upscale, Smooth) add their own time; a video is at least a minute per second here. */
  const afterIds=afterSteps.map(step=>step.capabilityId).join(",");
  const usualKey=`${manifest.id}|${String(draft.controls.quality??"")}|${String(draft.controls.length??"")}|${afterIds}`;
  useEffect(()=>{let current=true;const q=new URLSearchParams({capabilityId:manifest.id,...(draft.controls.quality!=null?{quality:String(draft.controls.quality)}:{}),...(draft.controls.length!=null?{length:String(draft.controls.length)}:{}),...(afterIds?{after:afterIds}:{})});
    /* The last time stays until the new one is in (no blink), and the slider settles before we ask. */const wait=setTimeout(()=>void call<{estimate:{seconds:number}|null}>(workspacePath(workspace.id,`run-estimate?${q}`)).then(b=>{if(current)setUsual(b.estimate?aboutTime(b.estimate.seconds):undefined);},()=>{}),250);return()=>{current=false;clearTimeout(wait);};},[usualKey,workspace.id]);
  async function writeVideoPrompt(){
    const start=draft.inputs.start_image,end=draft.inputs.end_image,original=String(draft.controls.prompt??"");
    const referenceEntries=REFERENCE_PORTS.flatMap((id,slot)=>{const assetId=draft.inputs[id]||draft.elementInputs[id]?.assetId;return assetId?[{slot,assetId}]:[];});
    const references=referenceEntries.map(entry=>entry.assetId);
    if(!start||locked)return;
    setBusy("video-prompt");setPromptProblem(undefined);setPromptUndo(undefined);
    let reader=imageReaderName();const began=Date.now();
    const tick=()=>{if(mounted.current)setPromptLabel({text:promptStep(Date.now()-began,reader)});};
    tick();const timer=setInterval(tick,500);
    void loadAiText(call,workspace.id).then(settings=>{reader=imageReaderName(settings);tick();},()=>{});
    let done=false;
    try{
      const endSlot=imagePorts.findIndex(port=>port.id==="end_image")+1;
      const direction=describeEndFrameMention(original,endSlot,!!end);
      const answer=await call<{prompt:string}>(workspacePath(workspace.id,"video-prompt"),"POST",{projectId:project.id,startImageId:start,...(end?{endImageId:end}:{}),referenceImageIds:references,intent:references.length?promptSlotsToPictures(direction,referenceEntries.map(entry=>entry.slot)):direction,seconds:Number(draft.controls.length??5)});
      if(!mounted.current)return;
      const result=promptPicturesToSlots(answer.prompt,referenceEntries.map(entry=>entry.slot));
      setDraft(current=>current.inputs.start_image===start&&current.inputs.end_image===end&&REFERENCE_PORTS.every((id,slot)=>(current.inputs[id]||current.elementInputs[id]?.assetId||"")===(referenceEntries.find(entry=>entry.slot===slot)?.assetId||""))&&String(current.controls.prompt??"")===original?(keptPrompt.keep(result),{...current,controls:{...current.controls,prompt:result}}):current);
      setPromptOn(true);done=true;setPromptUndo({before:original,after:result});
    }catch(e){if(mounted.current){const text=(e as Error).message;setPromptProblem({text,settings:/Settings/.test(text)});}}
    finally{
      clearInterval(timer);
      if(mounted.current){setBusy("");setPromptLabel(done?{text:"Done",done:true}:undefined);if(done)setTimeout(()=>{if(mounted.current)setPromptLabel(undefined);},1500);}
    }
  }
  const toast=useToast();
  /* One shared expander for every video prompt: the same Qwen3.5 9B service Image Studio uses. */
  const promptEnhancer=usePromptExpander({call,workspaceId:workspace.id,getPrompt:()=>String(draft.controls.prompt??""),setPrompt:text=>changeControl("prompt",text),disabled:locked,notify:toast,
    /* Create Video writes a whole video prompt in the shared H3 style (server/cinematography.ts H3_VIDEO_STYLE). */
    video:createVideoCandidate(manifest,manifest.id)?{seconds:Number(draft.controls.length??0)||undefined}:undefined});
  useEffect(()=>{if(saved)toast(saved);},[saved]);
  /* Make 3D keeps one detail select in the panel: the mesh-detail setting that already exists (octree_resolution, face_count). */
const make3d=layout==="make3d";const text3d=layout==="text3d";const threeD=make3d||text3d;
const meshDetail=make3d?manifest.controls.find(c=>c.type==="integer"&&(c.id==="octree_resolution"||c.id==="face_count")):undefined;
const meshDetailOptions=meshDetail?Array.from({length:Math.floor((Number(meshDetail.max)-Number(meshDetail.min))/Number(meshDetail.step??1))+1},(_,i)=>{const v=Number(meshDetail.min)+i*Number(meshDetail.step??1);return {value:v,label:String(v)};}):[];
const advanced=advancedControls(manifest,motionRoute).filter(c=>c.id!==meshDetail?.id);
  function controlField(c:(typeof manifest.controls)[number]){
    const label=c.id==="prompt"?(masked?"3 · Describe the change":motionRoute?"What should happen?":manifest.category==="motion"?"Describe the shot":promptCopy?.label??"Prompt"):c.id==="motion_prompt"?"Motion details":c.id==="negative"?"Negative prompt":c.label;
    if(c.disabledReason)return <Notice inline title={c.label}>{c.disabledReason}</Notice>;
    if(c.type==="string")return <PromptField textareaRef={c.id==="prompt"?promptArea:undefined} tokens={c.id==="prompt"&&imagePorts.length?mentionLabels:undefined} disabled={locked} label={label} compact={c.id!=="prompt"||motionRoute} placeholder={c.id!=="prompt"?`Enter ${label.toLowerCase()}`:motionRoute?"Describe the character, setting and action":masked?"Say what should be there instead, for example a red mug in place of the blue one":promptCopy?.placeholder??"Describe the shot"} value={String(draft.controls[c.id]??"")} onChange={v=>changeControl(c.id,v)} tools={c.id==="prompt"?<PromptEnhanceTools text={String(draft.controls[c.id]??"")} busy={promptEnhancer.busy} run={promptEnhancer.run} disabled={locked}/>:undefined}/>;
    if(c.type==="select")return <Row disabled={locked} label={label} display={String(draft.controls[c.id]??"")} value={draft.controls[c.id] as string|number} options={c.options?.map(v=>({value:v,label:String(v)}))} onChange={v=>changeControl(c.id,v)}/>;
    if(c.type==="boolean")return <Checkbox checked={!!draft.controls[c.id]} onChange={v=>changeControl(c.id,v)}>{label}</Checkbox>;
    return <TextField label={label} type="number" min={c.min} max={c.max} step={c.id==="strength"?"0.05":c.type==="integer"?1:"any"} value={String(draft.controls[c.id]??"")} onChange={v=>changeControl(c.id,v===""?"":Number(v))}/>;
  }
  const maskChoice=source&&trackingReady&&!selectedMask?<SegmentedTabs quiet label="Mask method" value={maskMethod} onChange={setMaskMethod} items={[{id:"track",label:"Select area"},{id:"upload",label:"Upload mask"}]}/>:null;
  const workerChoice=<TeamChoice label="Worker" display={worker?.name??"Choose a worker"} disabled={locked} value={workerId} onChange={setWorkerId} options={workers.map(w=>{const r=workerReadiness(executionManifest,w,undefined,draft.presetId);return {value:w.id,label:w.name,disabled:r.state!=="ready",status:r.state==="ready"?"ready":r.state==="offline"?"offline":r.state==="download_required"?"missing":"incompatible",detail:r.state!=="ready"?plainReasons(r.reasons,{settings:settingsPlace}):undefined};})}/>;
  const promptControl=manifest.controls.find(c=>c.id==="prompt"),optionalPrompt=promptOptional(manifest);
  /* Reference pictures (a style, an object, a person) go into one tray instead of a stack of boxes. */
  const framePorts=createSurface?manifest.inputs.filter(port=>port.type==="image"&&(port.id==="start_image"||port.id==="end_image")):[];
  /* Quality is the frame size the clip comes out at; the menu notes its length and speed. */
  const qualityOptions=resolutions.map(([id,size])=>({value:id,label:resolutionLabel(size.width,size.height),note:[length?`${draft.controls.length} s`:null,manifest.timing?`${manifest.timing.fps} fps`:null].filter(Boolean).join(" · ")}));
  const quality=qualityOptions.find(option=>option.value===selectedResolution);
  /* Quality tiers (video-tiers.ts, user 2026-12-05): Size picks the shape, Quality picks Draft 480p, 2K or 4K. */
  const tiered=offersTiers(manifest),tier=tiered?currentTier(manifest,draft):undefined,shapeNow=tiered?shapeOf(manifest,draft.controls):undefined;
  const pickShape=(key:string)=>{if(!locked)setDraft(d=>({...d,controls:tierControls(manifest,d.controls,currentTier(manifest,d),key)}));};
  const pickTier=(id:string)=>{if(!locked)setDraft(d=>({...d,tier:id,controls:tierControls(manifest,d.controls,tierById(id))}));};
  /* Speed is a quick camera setting like duration, so both share one Params row. */
  /* "Edit first frame": frame 1 of the clip becomes this slot's picture and opens in FotoField;
     "Use and go back" brings the edited frame back here (reference-return.ts). */
  const mediaEditor=useMediaEditor(),[frameBusy,setFrameBusy]=useState("");
  async function editFirstFrame(port:(typeof manifest.inputs)[number]){
    const sourceId=port.frameOf?draft.inputs[port.frameOf]:undefined;
    if(!sourceId||!mediaEditor.onEdit||frameBusy)return;
    setFrameBusy(port.id);problems.clear();
    try{
      const [still]=await readSweepFrames(assetUrl(workspace.id,sourceId),()=>[0]);
      try{
        const asset=await uploadAsset(call,workspace.id,project.id,new File([still.blob],"first-frame.png",{type:"image/png"}),{kind:"image",parentId:sourceId});
        setInput(port.id,asset.id);
        await mediaEditor.onEdit({src:assetUrl(workspace.id,asset.id),name:"First frame",mediaType:"image",intent:"edit",returnKey:`${key}:${port.id}`});
      }finally{URL.revokeObjectURL(still.url);}
    }catch(cause){problems.fail("The first frame did not open",(cause as Error).message,()=>void editFirstFrame(port),port.id);}finally{setFrameBusy("");}
  }
  const step=toolStep({viewer:workspace.role==="viewer",admin:workspace.role==="admin",signedOut:!canQueue,installing,line:install.line,waiting:install.waiting,blocker,ready,paused:paused&&{name:paused.name,details:paused.breaker?.reason},cloud:manifest.routes.some(route=>route.execution==="comfy_cloud"),onCloud:onlyCloud?{local:localCan}:undefined,
    parts:masked&&requirements?.state!=="ready"?{checking:requirements===null,missing:requirements?.missing??[],instructions:requirements?.instructions}:undefined});
  const shownStep=pending&&canQueue?{kind:"ready" as const}:step;
  /* Said here, so the same failed download does not also open the floating card. */
  useShownAtTool(shownStep.kind==="install-notice"?shownStep.job:undefined);
  /* A refusal is out of date once another step stands in Generate's place: the step says what to do now. */
  useEffect(()=>{if(step.kind!=="ready"&&problems.problem?.title==="This was not started")problems.clear();},[step.kind,problems.problem]);
  const textPrompt=manifest.controls.find(c=>c.id==="prompt"&&c.type==="string"&&!c.disabledReason);
  const promptEmpty=!!textPrompt&&!String(draft.controls.prompt??"").trim()&&errors.some(text=>text===`${textPrompt.label}: enter valid text.`||/^Choose an effect or describe/.test(text));
  const gone=[...unresolved,...unresolvedElements],isGone=(port:{id:string})=>gone.some(item=>item.id===port.id);
  const need=inputNeed({missing,unresolved:gone,waitingFiles,
    prompt:{empty:promptEmpty,text:isEffectClips(manifest.id)?"Choose an effect or describe what should happen.":undefined},
    issues:[{field:"prompt",on:errors.includes(TOO_LONG),text:TOO_LONG},{field:"references",on:!!referenceIssue},{field:sceneGuide?.id??"",on:!!sceneGuideIssue},{field:contract?.maskInput??"",on:invalidMask,text:"This mask does not fit this clip. Choose the area again."},{field:"motion_video",on:!!motionNotice}],errors});
  if(useTracking&&!selectedMask&&need&&need.field===contract?.maskInput)need.text="Select the area to change first.";
  /* Said where it is missing, after a press; it goes as soon as the field is filled. */
  const note=(field:string)=>asked&&step.kind==="ready"&&need?.field===field&&need.text?<FieldNote id={`need-${field}`}>{need.text}</FieldNote>:null;
  function generate(){
    if(busy)return;
    if(!pending&&need){problems.clear();setAsked(true);if(need.field==="prompt")setPromptOn(true);showField(need.field);return;}
    setAsked(false);void queue();
  }
  /* A card's Try again is a press on Generate as the screen is now, so it says a missing input too. */
  const generateNow=useLatest(generate);
  /* One box per media input. A reference picture is not one of these boxes. */
  function mediaZone(port:(typeof manifest.inputs)[number],referenceSlot=false){
    const isMask=!!contract&&port.id===contract.maskInput,sourceReady=!isMask||!!source;
    if(isMask&&useTracking&&!selectedMask)return <Described key={port.id} className="cf-form" data-need={port.id}>{maskChoice}{note(port.id)}</Described>;
    const options=assets.filter(a=>isMask?matchingMask(a,source,project.id,manifest):assetMatchesPort(a,port));
    const elementOptions=masked?[]:compatibleElementOptions(elements,port);
    const elementBinding=draft.elementInputs[port.id],elementValue=elementBinding?`${elementBinding.elementId}:${elementBinding.assetId}`:"",elementChoice=elementOptions.find(option=>option.value===elementValue);
    /* The longest clip a run takes is the one fact the drop zone itself says, in short words. */
    const clipHint=port.id==="motion_video"&&motionRoute?`Drop a video, up to ${Math.floor(MOTION_MAX_CLIP_SECONDS)} s`:undefined;
    const hint=isMask?(sourceReady?"White marks edits; black uses the source before export. Exported pixels can differ. The mask must match your clip frame for frame.":"Add a source clip first. The mask is checked against it."):clipHint;
    const supersedeReferenceDrop=()=>{if(referencePorts.includes(port))invalidateReferenceDrop(referenceDropEpoch);};
    const selected=assets.find(asset=>asset.id===draft.inputs[port.id]);
    return <Described key={port.id} className="cf-form" data-need={port.id}>{isMask&&maskChoice}{port.frameOf&&draft.inputs[port.frameOf]&&!draft.inputs[port.id]&&!locked&&mediaEditor.onEdit&&<Button variant="secondary" disabled={!!frameBusy} onClick={()=>void editFirstFrame(port)}>{frameBusy===port.id?"Opening frame 1…":"Edit first frame"}</Button>}{problems.card(port.id)}<TeamMediaInput error={slotErrors[port.id]} returnKey={`${key}:${port.id}`} tile={referenceSlot} onFiles={referenceSlot?files=>dropReferenceFiles(openReferencePorts,files):undefined} projectId={project.id} onReferenceClick={port.type==="image"&&!port.frameOf&&port!==sceneGuide&&!!(draft.inputs[port.id]||draft.elementInputs[port.id])&&!locked&&manifest.controls.some(c=>c.id==="prompt")?()=>mentionImage(port.id):undefined} onLoadMore={assetCursor?()=>void moreAssets():undefined} loadingMore={loadingAssets} loadMoreError={assetPageError} label={referenceSlot?"Add":make3d&&port.type==="image"?"Front":manifest.category==="motion"&&port.id==="start_image"?"Character image":masked&&port.id==="source_video"?"1 · Clip to change":masked&&port.id==="edit_mask"?"2 · Mask (white = change)":(manifest.category==="3d"?port.label:`${mediaLabels[port.id]??port.label}${port.id==="end_image"&&!port.required?" (optional)":""}`)} type={port.type} representation={port.representation} hint={hint} uploadLabel={isMask?(busy===port.id?"Validating mask…":"Validate and upload mask"):undefined} file={files[port.id]??null} selected={selected} element={elementChoice&&elementBinding?{name:elementChoice.label,src:assetUrl(workspace.id,elementBinding.assetId)}:undefined} options={options} characters={elementOptions.map(option=>({value:option.value,label:option.label,kind:option.note.split(" · ")[0],assetId:option.value.slice(option.value.indexOf(":")+1)}))} uploading={busy===port.id?(isMask?"Checking the mask…":"Uploading…"):undefined} onCharacter={value=>{supersedeReferenceDrop();setElementInput(port.id,value);}} disabled={locked||!sourceReady} canUpload={workspace.role!=="viewer"} workspace={workspace.id} onFile={file=>{supersedeReferenceDrop();setFiles(old=>{const next={...old,[port.id]:file};if(contract&&port.id===contract.sourceInput)next[contract.maskInput]=null;return next;});slotError(port.id,"");if(file)setDraft(d=>{const elementInputs={...d.elementInputs};delete elementInputs[port.id];return {...d,elementInputs};});if(contract&&port.id===contract.sourceInput)setInput(port.id,"");/* A chosen clip or image is uploaded at once, so "Queue" never waits on a hidden second step; masks keep their explicit validation. */if(file&&!isMask&&workspace.role!=="viewer")void upload(port.id,file);}} onSelect={id=>{supersedeReferenceDrop();setInput(port.id,id);if(!id)setElementInput(port.id,"");}} onUpload={()=>void upload(port.id)} onTrim={!(isOpenJutsuAdvanced(manifest.id)&&port.id==="source_video")&&port.type==="video"&&draft.inputs[port.id]?()=>setTrimInput({role:port.id,assetId:draft.inputs[port.id]}):undefined}/>
      {note(port.id)}{make3d&&port.type==="image"&&!referenceSlot&&!!draft.inputs[port.id]&&<Meta>Front</Meta>}{make3d&&filesOver&&port.type==="image"&&!referenceSlot&&<span className="cf-make3d-stack"><DropStack label="Front"/></span>}{trimInput?.role===port.id&&<TrimToFit workspace={workspace} project={project} call={call} assetId={trimInput.assetId} maxSeconds={port.id==="motion_video"&&motionRoute?MOTION_MAX_CLIP_SECONDS:undefined} open onClose={()=>setTrimInput(null)} onTrimmed={id=>{setFiles(old=>({...old,[port.id]:null}));setInput(port.id,id);onQueued();}}/>}</Described>;
  }
  /* Create Video's short panel (user, option 9): prompt, level, size / length / sound, More options, Generate.
     The quality ladder, Upscale, steps, the camera pad and the looks wait in More options. */
  const compact=createSurface&&!masked&&!finish&&!threeD;
  /* The upscaled drawing has no workflow for this start and end picture, so no Final there. */
  const noDeno=manifest.id==="hyperflow-h3-flash-i2v"&&draft.inputs.end_image&&!combinedVideoReferences&&renderEndPair?.id!=="hyperflow-h3-flash-flf2v-deno"&&draft.controls.quality!=="normal";
  const levels=tiered&&!noDeno;
  const stepsControl=manifest.controls.find(c=>c.id==="steps"&&c.type==="select"&&c.options?.length);
  const soundButton=audioChoice(manifest)&&!masked&&<ParamButton disabled={locked} title="Audio" icon={<Volume2 size={16}/>} label={h3GeneratedAudio(manifest)?(draft.audioPolicy==="replace"?"Sound: On":"Sound: Off"):audioLabels[draft.audioPolicy]} value={draft.audioPolicy} onChange={v=>setDraft(d=>({...d,audioPolicy:v}))} options={manifest.audioPolicies.map(p=>({value:p,label:h3GeneratedAudio(manifest)&&p==="replace"?"Generate sound":audioLabels[p]}))}/>;
  const stepsButton=stepsControl&&<ParamButton<string|number> disabled={locked} title="Quality steps" icon={<Gauge size={16}/>} label={`${String(draft.controls.steps??stepsControl.default??stepsControl.options![0])} steps`} value={(draft.controls.steps??stepsControl.default??stepsControl.options![0]) as string|number} options={stepsControl.options!.map(o=>({value:o as string|number,label:`${o} steps`}))} onChange={v=>changeControl("steps",v)}/>;
  const finishButton=tiered&&tier?<ParamButton disabled={locked} title="Quality" icon={<Sparkles size={16}/>} label={tier.label} value={tier.id} options={VIDEO_TIERS.map(item=>({value:item.id,label:item.label,note:tierNote(manifest,shapeNow?.[1],item)}))} onChange={pickTier}/>:offersFinishChoice(manifest)&&<ParamButton disabled={locked} title="Finish" icon={<Sparkles size={16}/>} label={finishLabels[finishValue as keyof typeof finishLabels]??"Normal"} value={finishValue} options={finishOptions} onChange={v=>changeControl("quality",v)}/>;
  const qualityBlock=<>{(finishButton||afterRows.length>0)&&<FinishParams lead={finishButton||undefined} rows={afterRows} choice={afterChoice} steps={afterSteps} onChange={setAfterChoice} disabled={locked}/>}
    {noDeno&&<Meta>Deno finish is unavailable for this start and end image workflow.</Meta>}</>;
  const cameraBlock=cameraRoute&&<div className="cf-form">
          <CameraPoseField inline label="Camera move" value={draft.cameraPose??cameraMovePose(cameraMove)} src={draft.inputs.start_image?assetUrl(workspace.id,draft.inputs.start_image):undefined} disabled={locked} onChange={pose=>setDraft(d=>({...d,cameraMove:pose?cameraPoseMove(pose):undefined,cameraPose:pose??undefined}))}/>
        </div>;
  const presetBlock=manifest.presets.length>0&&!masked&&!finish&&!threeD&&<PresetGrid label="Look">{manifest.presets.map(preset=><PresetCard key={preset.id} label={preset.title} thumb={preset.thumb} selected={draft.presetId===preset.id} onSelect={()=>choosePreset(preset.id)} icon={<WandSparkles size={18}/>}/>)}</PresetGrid>;
  /* What is switched on inside More options is said on its row, so nothing changes a clip from out of sight. */
  const activeOptions=compact?[
    draft.cameraPose||cameraMove?CAMERA_MOVES.find(move=>move.id===cameraMove)?.label??"Camera move":"",
    ...finishWords(afterRows,afterChoice),
    !tiered&&finishButton&&finishValue!=="normal"?finishLabels[finishValue as keyof typeof finishLabels]??"":"",
    stepsControl&&draft.controls.steps!==undefined&&draft.controls.steps!==stepsControl.default?`${draft.controls.steps} steps`:"",
    presetBlock?manifest.presets.find(preset=>preset.id===draft.presetId)?.title??"":"",
  ].filter(Boolean).join(" · "):"";
  return <div className="cf-production"><WorkflowDescription title={finish?.title??manifest.title}>{workflowInfo??<><Meta>{manifest.description}</Meta>{masked&&<MaskHowItWorks/>}{guide&&<HowItWorks compact title={guide.summary} lead="" steps={guide.steps.map(step=>({icon:<WandSparkles size={16}/>,...step}))}/>}<SourceCredit credit={manifest.credit}/></>}</WorkflowDescription><div className="cf-make3d-drop" onDragEnter={make3d?fileDragEnter:undefined} onDragLeave={make3d?fileDragLeave:undefined} onDrop={make3d?fileDrop:undefined}><Panel card={threeD} footer={<div className="cf-form">
    {!pending&&motionNotice&&<Notice here tone="info">{motionNotice}</Notice>}
    {problems.card()}
    {/* An unconfirmed request is a state, not a failure: it was asked again by itself, and Send again asks once more. */}
    {pending&&busy!=="queue"&&<Notice here tone="info" title="Not confirmed yet" details={unconfirmed||undefined} actions={<Button variant="ghost" onClick={()=>{saveIntent(null);setUnconfirmed("");}}>Discard</Button>}>{`We could not see whether it started. Send again starts ${pendingWords?`“${pendingWords.length>60?`${pendingWords.slice(0,57)}…`:pendingWords}”`:"it"}${pendingCloud?" on Comfy Cloud":""} if it is not running yet.${paid?" That can use credits.":""} It never starts twice.`}</Notice>}
    <Described className="cf-form">{note("")}
    <ToolStepSlot progress={installing?.state==="installing"?installStatus(installing)?.progress:undefined} step={starter.said&&(shownStep.kind==="wait"||shownStep.kind==="do"&&shownStep.action==="start")?{...shownStep,text:starter.said}:checkingWorker&&shownStep.kind==="do"?{...shownStep,label:"Checking…"}:shownStep} onAction={runStep} busy={starting||checkingWorker||sendingInstall} failure={installFailure||(justChecked&&shownStep.kind==="do"&&shownStep.action==="check"?"Checked just now.":"")||(starter.failed?plainProblem(starter.failed).text:"")}
      extra={step.kind==="do"&&step.action==="install"?<ModelTermsLine terms={install.terms}/>:undefined}
      notice={installing&&<InstallNotice inline brand call={call} workspaceId={workspace.id} job={installing} failure={installFailure} onStop={stopInstall} onRetry={startInstall} onCheck={()=>press(async()=>setInstallJob(await checkAgain(call,workspace.id,installing.workerId))).then(failure=>{setInstallFailure(failure);onQueued();})}/>}
      generate={<GenerateButton busy={!!busy} disabled={!!busy} onClick={generate} label={busy==="queue"?sending:pending?"Send again":make3d?"Generate Mesh":"Generate"} estimate={pending?undefined:usual}/>}/></Described>
  </div>}>
    <div className="cf-form"><ModelSelect {...modelCardText(threeD?(text3d?"Text to 3D":"Make 3D"):finish?.title??modelChoice?.title??manifest.title.split(" (")[0],threeD?manifest.title.split(" (")[0]:finish?.subtitle??modelChoice?.subtitle??manifest.title.split(" (")[1]?.replace(")","")??"Local ComfyUI")} video={cardLoop(manifest.id,manifest.title)??reelForManifest(manifest.id)??reelForSection("video")} value={manifest.id} options={(modelChoice?.options??workflowOptions).map(o=>o.note?{...o,label:o.note,note:o.label}:o)} onChange={changeModel} disabled={locked||!!finish} action={compact&&canQueue?<IconLink label="Edit in nodes" target="_self" href={`#nodes/feature/${manifest.id}`}><Workflow size={16}/></IconLink>:undefined}/>{top}{memoryTight&&<Notice here tone="info" title="Low free memory, a run may wait to start"/>}
      <fieldset disabled={locked} className="cf-fieldset">
        {imageTarget&&<TeamMediaInput projectId={project.id} error={slotErrors["@start_image"]} onLoadMore={assetCursor?()=>void moreAssets():undefined} loadingMore={loadingAssets} loadMoreError={assetPageError} workspace={workspace.id} label="Start image" type="image" accept="image/png,image/jpeg,image/webp" file={files["@start_image"]??null} selected={undefined} options={assets.filter(asset=>asset.media_type==="image")} disabled={locked} canUpload={workspace.role!=="viewer"} onSelect={id=>{if(id)void startWithAsset(imageTarget,"start_image",id);}} onFile={file=>{if(file)void startWith(imageTarget,"start_image",file);else{setFiles(old=>({...old,"@start_image":null}));slotError("@start_image","");}}} onUpload={()=>{const file=files["@start_image"];if(file)void startWith(imageTarget,"start_image",file);}}/>}
        {framePorts.length===2&&<UploadPair>{framePorts.map(port=>mediaZone(port))}</UploadPair>}
        {manifest.inputs.filter(port=>port!==sceneGuide&&!referencePorts.includes(port)&&!(framePorts.length===2&&framePorts.includes(port))).map(port=>mediaZone(port))}
        {referenceTarget&&referenceTargetCount>0&&<ReferenceTray label="References" max={referenceTargetCount} disabled={locked} onAssetDrop={id=>void startWithAsset(referenceTarget,"reference_image",id)} onFilesDrop={files=>{if(files[0])void startWith(referenceTarget,"reference_image",files[0]);}}
          addSlot={<TeamMediaInput error={slotErrors["@reference_image"]} tile projectId={project.id} workspace={workspace.id} label="Add" type="image" accept="image/png,image/jpeg,image/webp" hint={`Switches to ${referenceTarget.title}`} file={files["@reference_image"]??null} selected={undefined} options={assets.filter(asset=>asset.media_type==="image")} onLoadMore={assetCursor?()=>void moreAssets():undefined} loadingMore={loadingAssets} loadMoreError={assetPageError} disabled={locked} canUpload={workspace.role!=="viewer"} onSelect={id=>{if(id)void startWithAsset(referenceTarget,"reference_image",id);}} onFile={file=>{if(file)void startWith(referenceTarget,"reference_image",file);else{setFiles(old=>({...old,"@reference_image":null}));slotError("@reference_image","");}}} onUpload={()=>{const file=files["@reference_image"];if(file)void startWith(referenceTarget,"reference_image",file);}}/>}>{null}</ReferenceTray>}
        {referencePorts.length>0&&<div data-need={emptyReference?.id??"references"} onDragStart={event=>addKnownAssetDragType(event.dataTransfer,assets)}><ReferenceTray label={referencePorts.length===1?referencePorts[0].label:"References"} max={referencePorts.length} disabled={locked||!emptyReference} onAssetDrop={emptyReference?id=>void dropReferenceAsset(emptyReference,id):undefined} onExampleDrop={emptyReference?path=>dropReferenceExample(emptyReference,path):undefined} onFilesDrop={openReferencePorts.length?files=>dropReferenceFiles(openReferencePorts,files):undefined} addSlot={emptyReference?mediaZone(emptyReference,true):undefined}>{referencePorts.map(port=>{const asset=assets.find(a=>a.id===draft.inputs[port.id]),element=draft.elementInputs[port.id],assetId=asset?.id??element?.assetId;
          /* Chosen before and no longer there: an empty, removable place, so the press has somewhere to point. */
          if(isGone(port))return <div key={port.id} data-need={port.id} role="group" aria-label={port.label} aria-describedby={note(port.id)?`need-${port.id}`:undefined}><Thumb label={`${port.label}, no longer there`} onRemove={!locked?()=>{invalidateReferenceDrop(referenceDropEpoch);setInput(port.id,"");setElementInput(port.id,"");}:undefined}/></div>;
          return assetId?<Thumb key={port.id} label={port.label} src={assetUrl(workspace.id,assetId)} onActivate={!locked&&manifest.controls.some(c=>c.id==="prompt")?()=>mentionImage(port.id):undefined} onRemove={!locked?()=>{invalidateReferenceDrop(referenceDropEpoch);setInput(port.id,"");setElementInput(port.id,"");}:undefined} dragData={{type:"application/x-comfyfield-asset",value:assetId}}/>:null;})}</ReferenceTray>{referencePorts.filter(isGone).map(port=><div key={port.id} className="cf-form">{note(port.id)}</div>)}</div>}
        {referenceIssue&&<div data-need="references"><Notice here tone="info" title="Check character references">{referenceIssue}</Notice></div>}
        {sceneGuide&&<Collapsible title={sceneGuideSelected?"Scene guide added":"Scene guide (optional)"} open={sceneGuideSelected||!!files[sceneGuide.id]||undefined}>
          <Meta>Add one picture showing the replacement characters together in their intended positions. Keep their individual reference pictures above.</Meta>
          {mediaZone(sceneGuide)}
          {sceneGuideIssue&&<Notice here tone="info">{sceneGuideIssue}</Notice>}
        </Collapsible>}
        <Rule/>
        {masked&&source&&<ParamButton disabled={locked} title="Edit ideas" icon={<WandSparkles size={16}/>} label="Edit ideas" value={MASK_EDIT_IDEAS.find(idea=>idea.prompt===draft.controls.prompt)?.value??"custom"} options={MASK_EDIT_IDEAS.map(idea=>({value:idea.value as string,label:idea.label}))} onChange={value=>{const idea=MASK_EDIT_IDEAS.find(idea=>idea.value===value);if(idea)changeControl("prompt",idea.prompt);}}/>}
        {promptControl&&optionalPrompt&&<ToggleRow label="Prompt" checked={promptOn} onChange={setPromptOn} disabled={locked}/>}
        {promptControl&&(!optionalPrompt||promptOn)&&<Described className="cf-form" data-need="prompt">{controlField(promptControl)}{note("prompt")}</Described>}
        {createSurface&&usesH3Prompt(manifest)&&draft.inputs.start_image&&<><Button variant="secondary" disabled={locked} onClick={()=>void writeVideoPrompt()}>{busy==="video-prompt"&&promptLabel?<ShimmerText>{promptLabel.text}</ShimmerText>:promptLabel?.done?promptLabel.text:"Write prompt from images"}</Button>{promptUndo&&String(draft.controls.prompt??"")===promptUndo.after&&!busy&&<Button variant="ghost" onClick={()=>{const before=promptUndo.before;keptPrompt.keep(before);setDraft(d=>({...d,controls:{...d.controls,prompt:before}}));setPromptUndo(undefined);}}>Undo</Button>}<Meta>Sends your reference images to ChatGPT or your own text API.</Meta>{promptProblem&&<Notice here title="The prompt was not written" details={promptProblem.text} actions={<>{promptProblem.settings&&onWorkerSettings?<Button variant="secondary" onClick={onWorkerSettings}>Open Settings</Button>:<Button variant="secondary" disabled={locked} onClick={()=>void writeVideoPrompt()}>Try again</Button>}</>}>{plainProblem(promptProblem.text,{settings:settingsPlace}).text}</Notice>}</>}
        {isOpenJutsuAdvanced(manifest.id)&&manifest.controls.filter(c=>c.id==="roles").map(c=><div key={c.id}>{controlField(c)}</div>)}
        {manifest.controls.filter(c=>c.id==="motion_prompt"&&!motionRoute).map(c=><div key={c.id}>{controlField(c)}</div>)}
        {compact&&levels&&tier&&<VideoLevel tier={tier.id} onPick={pickTier}/>}
        {(size||qualityOptions.length>0||lengthControl||aspect||count||openJutsuClip)&&<Params row={compact&&!aspect&&!count&&!openJutsuClip}>
          {size?<ParamButton disabled={locked} title={openJutsuFlash?"Resolution":"Size"} icon={<Maximize2 size={16}/>} label={sizeLabel(size.id,draft.controls[size.id]??size.default)} value={String(draft.controls[size.id]??size.default)} onChange={v=>changeControl(size.id,size.options?.find(o=>String(o)===v)??v)} options={(size.options??[]).map(o=>({value:String(o),label:sizeLabel(size.id,o)}))}/>:tiered?<ParamButton disabled={locked} title="Size" icon={<Maximize2 size={16}/>} label={shapeNow?shapeLabel(shapeNow[1]):"Choose size"} value={shapeNow?.[0]??""} options={shapes(manifest).map(([key,shape])=>({value:key,label:shapeLabel(shape)}))} onChange={pickShape}/>:qualityOptions.length>0?<ParamButton disabled={locked} title="Size" icon={<Maximize2 size={16}/>} label={quality?.label??"Choose size"} value={selectedResolution} options={qualityOptions} onChange={id=>{if(locked)return;const selected=manifest.resolutions![id];setDraft(d=>({...d,controls:{...d.controls,width:selected.width,height:selected.height}}));}}/>:null}
          {lengthControl&&<DurationPicker disabled={locked} value={Number(draft.controls[lengthControl.id]??lengthControl.default)} min={lengthControl.min??1} max={lengthControl.max??10} step={lengthControl.step??1} stops={lengthControl.options?.length?lengthOptions.map(o=>o.value):undefined} format={lengthLabel} onChange={v=>changeControl(lengthControl.id,v)}/>}
          {aspect&&<ParamButton<string|number> disabled={locked} title="Aspect ratio" icon={<RectangleHorizontal size={16}/>} label={String(draft.controls[aspect.id]??aspect.default??aspect.options![0])} value={(draft.controls[aspect.id]??aspect.default??aspect.options![0]) as string|number} onChange={v=>changeControl(aspect.id,v)} options={aspect.options!.map(o=>({value:o as string|number,label:String(o)}))}/>}
          {count&&<ParamButton<number> disabled={locked} title="Images" icon={<Images size={16}/>} label={`${Number(draft.controls[count.id]??count.default??count.min)} ${Number(draft.controls[count.id]??count.default??count.min)===1?"image":"images"}`} value={Number(draft.controls[count.id]??count.default??count.min)} onChange={v=>changeControl(count.id,Number(v))} options={countOptions(count).map(n=>({value:n,label:String(n)}))}/>}
          {openJutsuClip&&<OpenJutsuSourceSettings key={openJutsuClip.id} asset={openJutsuClip} workspace={workspace} project={project} call={call} disabled={locked||!!files.source_video}
            onChanged={(id,asset)=>{
              if(asset)setAssets(current=>mergeAssets([asset],current));
              setFiles(old=>({...old,source_video:null}));
              setInput("source_video",id);
              onQueued();
            }}/>}
          {compact&&soundButton}
        </Params>}
        {!compact&&qualityBlock}
        {finish?.params}

        {!compact&&(soundButton||stepsButton)&&<Params>{soundButton}{stepsButton}</Params>}
        {meshDetail&&<Params><ParamButton disabled={locked} title="Mesh detail" icon={<Maximize2 size={16}/>} label={String(draft.controls[meshDetail.id]??meshDetail.default)} value={Number(draft.controls[meshDetail.id]??meshDetail.default)} options={meshDetailOptions} onChange={v=>changeControl(meshDetail.id,v)}/></Params>}
        {!finish&&<Row subtle={!activeOptions} disabled={locked} label={compact?"More options":"Advanced settings"} display={activeOptions||"Optional controls"} onClick={()=>setAdvancedOpen(true)}/>}
      </fieldset>
      {!compact&&canQueue&&!finish&&!threeD&&<LinkButton variant="ghost" href={`#nodes/feature/${manifest.id}`}>Edit in nodes</LinkButton>}
      <fieldset disabled={locked} className="cf-fieldset">
        {!compact&&presetBlock}
        {masked&&selectedMask&&contract&&<Button variant="secondary" disabled={locked} onClick={()=>setInput(contract.maskInput,"")}>Change area</Button>}
        {masked&&selectedMask&&source&&<TrackedMaskReview key={selectedMask.id} workspace={workspace.id} source={source} mask={selectedMask}/>}
      </fieldset>
      {motionRoute&&authorized&&canQueue&&poseBinding&&<Suspense fallback={null}><PosePreview key={JSON.stringify(poseBinding)} binding={poseBinding} call={call} disabled={!!pending||!!busy}/></Suspense>}
        {useTracking&&!selectedMask&&maskCreator&&source&&contract&&<RegionMaskCreator pointManifest={catalogue.find(item=>item.id==="sam31-video-point-mask"&&item.coverage.local==="implemented")} backgroundManifest={catalogue.find(item=>item.id==="sam31-video-background-mask"&&item.coverage.local==="implemented")} userId={user.id} onBusyChange={setTrackingBusy} key={`${source.id}:${maskCreator.id}`} manifest={maskCreator} workers={workers} workspace={workspace} project={project} source={source} call={call} canEdit={canQueue&&authorized&&workspace.role!=="viewer"} onApproved={asset=>{setAssets(current=>mergeAssets([asset],current));setInput(contract.maskInput,asset.id);}}/>}
      {masked&&source&&selectedMask&&!invalidMask&&<Suspense fallback={null}><MaskCorrectionEditor key={`correct:${selectedMask.id}`} workspace={workspace.id} userId={user.id} source={source} mask={selectedMask} call={call} disabled={!canQueue||!authorized||workspace.role==="viewer"||!!pending||!!busy||trackingBusy} onBusyChange={setCorrectionBusy} onCorrected={asset=>{setAssets(current=>mergeAssets([asset],current));setInput(contract!.maskInput,asset.id);}}/></Suspense>}
      <fieldset disabled={locked} className="cf-fieldset">
        {!compact&&cameraBlock}
        <span className="cf-scroll-reserve" aria-hidden/>
      </fieldset>
    </div>
  </Panel></div><ProductionContent><TeamRuns workspace={workspace} project={project} user={user} call={call} canEdit={canQueue} authorized={authorized} version={runVersion} titles={catalogueTitles(catalogue)} capabilityId={[manifest.id,...(endPair?[endPair.id]:[])]} feed={feedKind(manifest)?feedScope(catalogue,feedKind(manifest)!,[manifest.id,...(endPair?[endPair.id]:[])]):undefined} examples={manifest.outputs.some(p=>p.type==="video")?"video":manifest.outputs.some(p=>p.type==="image")?"image":undefined} outputAction={onUseImage?run=>run.output_ids[0]?<Button variant="secondary" onClick={()=>onUseImage(run.output_ids[0])}>Use for 3D</Button>:null:undefined} hero={latest=>(capabilitySurface(manifest)==="image"||(!manifest.outputs.some(p=>p.type==="video")&&manifest.category!=="3d"))?undefined:<ToolHero latest={latest} kind={finish?"enhance":manifest.id===VIDEO_REFRAME_ID?"reframe":isEffectClips(manifest.id)?"effects":manifest.category==="3d"?"model3d":capabilitySurface(manifest)==="motion"||manifest.category==="motion"?"motion":capabilitySurface(manifest)==="video-effect"?"restyle":isObjectSwapWorkflow(manifest.id)?"swap":"create"} workflowId={manifest.id}/>} /></ProductionContent><Dialog className="ds-advanced-dialog" open={advancedOpen&&!locked} title={compact?"More options":"Advanced"} onClose={closeAdvanced} footer={<Button variant="primary" onClick={closeAdvanced}>Done</Button>}><div className="cf-advanced-grid">
    {compact&&<div className="cf-advanced-grid__full cf-form">{qualityBlock}{stepsButton&&<Params>{stepsButton}</Params>}{cameraBlock}{presetBlock}</div>}
    {advanced.map(c=><div key={c.id}>{controlField(c)}</div>)}{seed&&<TextField label="Seed" type="number" min={seed.min} max={seed.max} step={1} value={String(draft.controls.seed??"")} onChange={v=>changeControl("seed",v===""?"":Number(v))}/>}{(!ready||workers.length>1)&&workerChoice}{masked&&<div className="cf-advanced-grid__full"><Collapsible title="Requirements"><Meta>Constant 16 FPS · 17–81 frames · 4n+1 frames · timestamp zero · dimensions divisible by 16 · up to 832 pixels per side and 399360 pixels per frame · square pixels · no rotation · source may include audio · mask must be grayscale and silent · output is muted</Meta></Collapsible></div>}</div></Dialog></div>;
}


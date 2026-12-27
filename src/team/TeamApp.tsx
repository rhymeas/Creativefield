import {Box,CircleHelp,Clapperboard,Footprints,Image as ImageIcon,House,Library as LibraryIcon,Palette,Sparkles,Video,Workflow} from "lucide-react";
import {annotationStorageKey,imageAnnotationsSchema} from "../image/annotations";
import {StartScreen} from "./StartScreen";
import {GettingStarted} from "./GettingStarted";
import {ProjectPicker} from "./ProjectPicker";
import {Welcome} from "./Welcome";
import {ToolInstallSlot} from "./ToolInstall";
import {CloudSignIn,reopenCloudSignIn,type CloudAccountFacts} from "./CloudSignIn";
import {AccountDialog} from "./AccountDialog";
import {CloudRunDialog,type CloudRunDialogKind} from "./CloudRunDialog";
import {swapPicks} from "./swap-flow";
import {changeChoiceFromHash,type StartTask} from "./start-tasks";
import {ProjectCreateDialog,TeamProjects,useProjectSelection} from "./TeamProjects";
import {useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {beginReferenceEdit} from "./reference-return";
import {dropRoute} from "./canvas/material-drop";
import {usePhone,IconButton,type NavItem,Panel,Reveal,AmbientReelProvider,MediaEditProvider,type MediaEditSource,type MediaToolSet,ScrollFades,useDensity,Button,EmptyState,Page,ProblemBar,Dialog,TopBar,WorkspaceBar,LinkButton,HoverPreview,BrandLogo} from "../ds";
import {assetUrl,composerAssets,composerResultAssets,mergeAssets,postRun,uploadAsset,workspacePath,type Asset,type Call,type Run,type User,type Workspace,type Project,type Worker,type Catalogue,type CharacterRecord} from "./api";
import {mediaPlace} from "./media-place";
import {TeamComposer} from "./TeamComposer";
import {VIDEO_REFRAME_HASH,VIDEO_REFRAME_ID} from "../capabilities/video-reframe";
import {TeamLibrary,TeamRuns} from "./TeamLibrary";
import {mediaGeneration} from "./media-generation";
import {feedScope,feedVisibleRuns} from "./media-feed";
import {groupMenu} from "./menu-groups";import {NAV_PREVIEWS} from "./nav-previews";
import {imageEntryTool,mediumMenus} from "./tool-menus";
import {UpdateAlert} from "./UpdateAlert";
import {JobQueueIndicator} from "./JobQueueIndicator";
import {TeamChoice} from "./TeamChoice";
import {pictureSize,imageUpscaleActions,upscaleRunBodies} from "./picture-upscale";import {bestWorkerReadiness,defaultDraft,draftKey,restoreDraft,refreshWorkerInventory,workerReadiness} from "./state";
import {AppProblems,keptCheck,useKeptRead,useScreenReload,type AppFailure} from "./app-problems";
import {signOutOfComfy} from "./cloud-sign-out";
import {choiceFailure} from "./workspace-choice";
import {audienceOf} from "./audience";
import type {Readiness} from "../capabilities/types";
import "./team.css";
import {isMaskedEdit} from "./masked-state";
import {WorkflowInfoProvider,WorkflowInfoButton} from "./workflow-info";
import {BlockWorkspace,filmStudioInstalled} from "./BlockShot";
import {KeptScreens,keptScreenKey} from "./kept-screens";
import {reelForSection} from "./reels";
import {capabilityFunction,capabilityPurpose,capabilitySurface,isCreateVideoWorkflow,isVideoWorkflow} from "../capabilities/surfaces";
import {identityPhotosetWorkerAllowed} from "../image/identity-photoset";
import {fotoFieldRoutes} from "../image/editor/edit-routes";
import {addCharacterReferences,defaultImageDraft,imageDraftWithReferences,imageRunBodies,restoreImageRetakeDraft,type ImageDraft} from "../image/image-state";
import {isEffectClips,isFlashVideoCreate,isOpenJutsuSingleSwap,routeImageToVideo,routeImageToVideoDraft,routeTask} from "../capabilities/tasks";
import {roleCandidates,roleOf} from "../capabilities/roles";
import type {AudioRequirements} from "./audio/state";
import {videoModeFromHash,type VideoEditRequirements} from "./video-edit/state";
import {videoEditRequirementsPath,videoExtensionRoute} from "./video-edit/extension-route";
import {AudioStudio,CapabilityCatalogue,CharacterWorkspace,ChatgptImageStudio,CloudRenderStudio,ComfyLibraryPanel,ComfyNodes,EnhanceVideo,Guide,ImageEditor,ImageStudio,ImageTo3DPanel,KeyframeStudio,ModelToolsPanel,OnboardingGate,ReferenceReplacePanel,SwapPanel,TeamSettings,TeamStoryboard,TextTo3DPanel,ThreeDStudio,TransformVideo,VideoEditStudio} from "./lazy-screens";
import {useIntentReference} from "./intent/useIntentReference";
import {prefillComposer} from "./intent/prefill";
import {ChatgptUnavailable,ModeScreen,pipelineChoices} from "./ModeScreen";
import {AccountControl,useDeveloperMode,useWorkspaceMode} from "./AccountControl";
import {chooseIntent,intentDraft,intentModelsReady,type IntentModels} from "./intent/plan";
import type {IntentTarget} from "./intent/router";
import {nativeWorkflowHash,videoWorkflowMode,type VideoWorkspaceMode} from "./workflow-navigation";
import {isOpenJutsuAdvanced} from "../capabilities/openjutsu-advanced";
import {shownWorkers,imageTabFor,resolveScreen,type ImageTab,type NavigationInput,type PlaceId,type ResolvedScreen,type RunTarget} from "./navigation";
export {imageTabFor,imageTabTarget,imageTabs} from "./navigation";
export type {ImageTab,RunTarget} from "./navigation";
import {sectionFromHash} from "./route-state";
import {videoWorkflowHash} from "../ui/studio-route";
import {selectTransformManifest} from "./transform-video-state";
import {CLOUD_REPLACE_MODELS,carryCreateDraft,imageDraftForTab,imageModelsForTab,isCloudWorker,targetWorkers} from "./workspace-drafts";import {useImagePromptDraft} from "./prompt-drafts";import {ImageSetupStep,SetupEmpty} from "./ImageSetupStep";import {workflowPress} from "./menu-press";import {RecoveryScreen} from "./RecoveryScreen";import {platform} from "../platform/bridge";
import {VIDEO_MENU_ICONS,importedHint,isImageCapability,isImported,menuTitle,sectionOf,videoWorkflowFromHash} from "./workspace-menu";
import {catalogueTitles} from "./job-queue";
import {ConnectionContext,ToolHero,type HeroKind} from "./heroes";
import {ProductionContent} from "./ProductionWorkspace"; import {AppOnly,appOnlyTool} from "./RunHere";
import {RecreateMediaProvider,RecreateProvider,RescueProvider,type RecreateMedia,type RecreateRun,type RescueRun} from "./recreate";
import {isOutOfMemory,smallerRun} from "../capabilities/memory-rescue";

export {videoWorkflowMode} from "./workflow-navigation";
export function TeamWorkspace({user,workspace,workspaces,onWorkspace,call,authorized,offline,onSignOut,onAccount,onReconnect}:{user:User;workspace:Workspace;workspaces:Workspace[];onWorkspace:(id:string)=>void;call:Call;authorized:boolean;offline:boolean;onSignOut:()=>Promise<void>;onAccount:()=>Promise<void>;onReconnect:()=>unknown}){
  /* On a phone the top bar keeps only the job queue and the account; Run on and the rest move into its More sheet. */
  const phone=usePhone();
  const [routeHash,setRouteHash]=useState(location.hash);
  const [onboardingOpen,setOnboardingOpen]=useState(false);
  const [setupOpen,setSetupOpen]=useState(false);
  /* First run: only an admin of this workspace sees the setup gate; the server keeps completion and the
     chosen models folder, so another browser on the same workspace does not ask again. */
  useEffect(()=>{
    if(!authorized||workspace.role!=="admin"||user.guest)return;/* The hosted app has no folders or servers to set up. */
    let current=true;
    void call<{completed:boolean;dismissed:boolean}>(workspacePath(workspace.id,"onboarding"),"GET")
      .then(state=>{if(current&&!state.completed&&!state.dismissed)setOnboardingOpen(true);})
      .catch(()=>{});
    return()=>{current=false;};
  },[authorized,workspace.id,workspace.role,call]);
  const [route,setRoute]=useState(sectionFromHash(location.hash)),[modelsRequested,setModelsRequested]=useState(false),[creatingProject,setCreatingProject]=useState(false);
  const {projects,projectsLoading,project,projectId,setProjectId,replaceProjects,addProject}=useProjectSelection(user.id,workspace.id);
  const [allWorkers,setWorkers]=useState<Worker[]>([]),[catalogue,setCatalogue]=useState<Catalogue>([]),[capabilityId,setCapabilityId]=useState("");
  const [addressWorkflow,setAddressWorkflow]=useState<string|null>(()=>videoWorkflowFromHash(location.hash)??null);
  const [videoMode,setVideoMode]=useState<VideoWorkspaceMode>(()=>videoModeFromHash(location.hash)??"create");
  const [imageDraft,setImageDraft]=useState<ImageDraft>({controls:{}}),[imageAssets,setImageAssets]=useState<Asset[]>([]),[imageRuns,setImageRuns]=useState<Run[]>([]),[imageBusy,setImageBusy]=useState(false),[imageIntentKey,setImageIntentKey]=useState("");
  const [storyboardImage,setStoryboardImage]=useState<{projectId:string;workspaceId:string;assetId:string}|null>(null);
  const [storyboardIdea,setStoryboardIdea]=useState<{projectId:string;workspaceId:string;text:string}|null>(null);
  /* The draft each image tab was left with, so a tab switch returns to the same picture and preset. */
  const imageDraftMemory=useRef<Record<string,ImageDraft>>({});
  /* Free input lives in the Simple and Canvas workspaces now (user 2026-12-01): Studio has no free input bar. */
  const [error,setError]=useState<AppFailure|null>(null),[version,setVersion]=useState(0),[checking,setChecking]=useState(false),[extensionWorker,setExtensionWorker]=useState<string>(),[catalogueLoaded,setCatalogueLoaded]=useState(false);
  /* A failed read is named and repeated by reading again; a failed press is named and repeats that press. */
  const fail=useCallback((title:string,cause:unknown,again?:(()=>unknown)|"load")=>setError({title,raw:(cause as Error).message,...(again==="load"?{load:true}:{again})}),[]);
  const cloudDraftRef=useRef<{workspaceId:string;projectId:string;inputs:Record<string,string>;prompt:string}>();
  const [routerIncoming,setRouterIncoming]=useState<{workspaceId:string;projectId:string;inputs:Record<string,string>;prompt:string}>();
  const [routerImageTab,setRouterImageTab]=useState<ImageTab>("create");
  const [runOn,setRunOn]=useState<RunTarget>("local"),[cloudDialog,setCloudDialog]=useState<CloudRunDialogKind|null>(null);
  const [settings,setSettings]=useState<"account"|"workers"|null>(null);
  const modelsReturnHash=useRef(route==="catalogue"?"#make":routeHash);
  const closeSettings=useCallback(()=>setSettings(null),[]);
  const openModels=useCallback(()=>setModelsRequested(true),[]);
  useEffect(()=>{if(!authorized){setSettings(null);setModelsRequested(false);}},[authorized]);
  useEffect(()=>{const update=()=>{const next=sectionFromHash(location.hash);setRouteHash(location.hash);setRoute(next);setModelsRequested(false);if(next!=="catalogue")modelsReturnHash.current=location.hash;const mode=videoModeFromHash(location.hash),workflow=videoWorkflowFromHash(location.hash);if(mode)setVideoMode(mode);else if(workflow)setVideoMode("create");setAddressWorkflow(workflow??null);};addEventListener("hashchange",update);return()=>removeEventListener("hashchange",update);},[]);
  useEffect(()=>{if(routeHash==="#video/transform/edit")location.hash="video/edit";},[routeHash]);
  const refresh=useCallback(()=>setVersion(v=>v+1),[]);
  const back=useScreenReload(refresh);
  useEffect(()=>{if(!authorized)return;const timer=setInterval(refresh,60000);return()=>clearInterval(timer);},[authorized,refresh]);
  /* A failed requirements check keeps the tools as they were and asks again. */
  const audioCheck=useKeptRead<AudioRequirements>(call,authorized?workspacePath(workspace.id,"audio-requirements"):null,version),audioRequirements=audioCheck.value;
  const videoCheck=useKeptRead<VideoEditRequirements>(call,authorized?videoEditRequirementsPath(workspacePath(workspace.id,"video-extension-requirements"),extensionWorker):null,version),videoEditRequirements=videoCheck.value;
  useEffect(()=>{
    if(!authorized)return;let current=true;
    void Promise.all([call<Project[]>(workspacePath(workspace.id,"projects")),call<Worker[]>(workspacePath(workspace.id,"workers")),call<Catalogue>(workspacePath(workspace.id,"catalogue"))]).then(([p,w,c])=>{if(!current)return;replaceProjects(p);setWorkers(w);setCatalogue(c);setCatalogueLoaded(true);setError(old=>old?.load?null:old);}).catch(e=>{if(current)fail("Projects and tools did not load",e,"load");});
    return()=>{current=false;};
  },[call,workspace.id,version,authorized,replaceProjects]);
  useEffect(()=>{
    if(route!=="video"||["create","edit","transform","effects","workflow"].includes(videoMode))return;
    setCapabilityId(id=>{
      const selected=catalogue.find(m=>m.id===id);
      if(selected&&(isCreateVideoWorkflow(selected)&&isFlashVideoCreate(selected.id)||capabilitySurface(selected)==="video-enhance"))return id;
      const flash=catalogue.filter(m=>m.coverage.local==="implemented"&&isFlashVideoCreate(m.id));
      return routeTask("video.create",flash)?.pack.id??flash.find(m=>m.category==="t2v")?.id??"";
    });
  },[route,catalogue,videoMode]);
  /* Remember a valid named video for the next visit to the bare video address. */
  useEffect(()=>{
    if(!addressWorkflow)return;
    const named=catalogue.find(m=>m.id===addressWorkflow);
    if(!named&&!catalogue.length)return;
    if(named&&route==="video"&&isVideoWorkflow(named)&&(isEffectClips(named.id)||!isCreateVideoWorkflow(named)||isFlashVideoCreate(named.id))){setCapabilityId(named.id);setVideoMode(videoWorkflowMode(named));}
    setAddressWorkflow(null);
  },[addressWorkflow,catalogue,route]);
  /* The Comfy account behind the cloud key, shown in the user menu. */
  const [workspaceMode,setWorkspaceMode]=useWorkspaceMode(user,call,failure=>setError(old=>choiceFailure<AppFailure>(old,failure)));
  const [developerMode,setDeveloperMode]=useDeveloperMode(user,call);
  const [account,setAccount]=useState<CloudAccountFacts|null>(null),[cloudSignIn,setCloudSignIn]=useState(reopenCloudSignIn),[accountOpen,setAccountOpen]=useState(false),[guide,setGuide]=useState(false);
  useEffect(()=>{if(!authorized)return;let live=true;void call<NonNullable<typeof account>>(workspacePath(workspace.id,"cloud-account")).then(a=>{if(live)setAccount(a);}).catch(()=>{if(live)setAccount(old=>old??{connected:false});});return()=>{live=false;};},[authorized,workspace.id,call]);
  /* The website never waits for the account answer for good: after 4 seconds it counts as not connected. */
  useEffect(()=>{const late=setTimeout(()=>setAccount(old=>old??{connected:false}),4000);return()=>clearTimeout(late);},[workspace.id]);
  /* A port in a worker's name is a technical detail: Developer Mode only (navigation.ts). */
  const workers=useMemo(()=>shownWorkers(allWorkers,developerMode),[allWorkers,developerMode]);
  const cloudWorker=workers.find(isCloudWorker),runWorkers=targetWorkers(workers,runOn==="router"?"local":runOn),cloudConsentKey=`comfyfield.cloud-consent:v1:${user.id}:${workspace.id}`;
  useEffect(()=>{if(runOn==="cloud"&&!cloudWorker){setRunOn("local");setCloudDialog(null);}},[runOn,cloudWorker]);
  /* A signed-in guest always runs on their Comfy Cloud, also after a reload. */
  /* A guest never runs on this computer: before signing in Run on is Comfy Router, whose panel offers the sign-in. */
  useEffect(()=>{if(!user.guest)return;const cloudJobs=!!account?.connected&&account.canSubmit!==false&&!!cloudWorker;if(runOn==="local"||runOn==="cloud"&&!cloudJobs)setRunOn(cloudJobs?"cloud":"router");},[user.guest,account?.connected,account?.canSubmit,cloudWorker,runOn]);
  const canCreate=workspace.role!=="viewer"&&authorized&&!offline;
  const intent=useIntentReference({workspaceId:workspace.id,projectId:project?.id,canCreate,call}),{reference:intentReference,setReference:setIntentReference,setError:setIntentReferenceError}=intent;
  const audioReady=canCreate&&audioRequirements?.state==="ready";
  const trimReady=workspace.role!=="viewer"&&authorized&&videoEditRequirements?.trim.state==="ready";
  const statuses:Record<string,Readiness>=Object.fromEntries(catalogue.map(m=>{
    const readiness=bestWorkerReadiness(m,runWorkers);
    return [m.id,offline?{state:"offline",reasons:["The team server cannot confirm worker readiness."],missing:readiness.missing}:readiness];
  }));
  const routeFor=(id:string,candidates=runWorkers)=>{const m=catalogue.find(x=>x.id===id&&x.coverage.local==="implemented");if(!m||!canCreate)return undefined;const w=candidates.filter(worker=>workerReadiness(m,worker).state==="ready").sort((a,b)=>a.id.localeCompare(b.id))[0],r=m.routes.find(r=>r.execution==="local_comfy"&&r.implementation==="implemented")?.id;return w&&r?{manifest:m,workerId:w.id,routeId:r}:undefined;};
  const objectSwapLocal=routeTask("video.swap-thing",catalogue)?.pack;
  const replaceRoute=routeFor("scail2-character-replace");
  const localWorkers=targetWorkers(workers,"local");
  const readyIds=new Set(Object.keys(statuses).filter(id=>statuses[id].state==="ready"));
  const localReady=runOn==="local"||runOn==="router"?readyIds:new Set(offline?[]:
    catalogue.filter(m=>localWorkers.some(w=>workerReadiness(m,w).state==="ready")).map(m=>m.id));
  const workspaceAudience=user.guest?(account?.connected?"signed-in-guest":"guest"):"local";
  const hosted=workspaceAudience!=="local";
  const readCloudConsent=()=>{try{return localStorage.getItem(cloudConsentKey)==="yes";}catch{return false;}};
  const navigationInput:NavigationInput={
    hash:routeHash,
    audience:workspaceAudience,
    localSingleUser:user.localSingleUser,
    /* A phone that looks at this computer from afar must not be able to close the app on it. */
    remoteDevice:phone&&!["localhost","127.0.0.1","[::1]"].includes(globalThis.location?.hostname??"localhost"),
    hostedAccount:!!user.account,
    workspaceAdmin:workspace.role==="admin",
    hasProject:!!project,
    canCreate,
    hasWorkers:workers.length>0,
    workspaceCount:workspaces.length,
    access:offline?"offline":authorized?"ready":"reconnect",
    runTarget:runOn,
    cloud:{worker:!!cloudWorker,connected:account?.connected,canSubmit:account?.canSubmit,consent:readCloudConsent(),pending:account===null},
    catalogue:offline||!authorized||project||catalogue.length?catalogue:null,
    ready:readyIds,
    localReady,
    requirements:{
      audio:audioRequirements?(audioRequirements.state==="ready"?"ready":"unavailable"):"checking",
      trim:videoEditRequirements?(trimReady?"ready":"unavailable"):"checking",
      editArea:false,changeSwap:!!objectSwapLocal,
    },
    openJutsuExperiment:replaceRoute?.manifest.id,filmStudioInstalled,workspaceMode,developerMode,desktopApp:platform.kind==="desktop",
    models:{open:modelsRequested,returnHash:modelsReturnHash.current},
    selection:{videoMode,workflowId:capabilityId,imageTab:routerImageTab},
  };
  const navigation=resolveScreen(navigationInput);
  const workspaceMenu=navigation.menu;
  const modelsOverlay=navigation.overlay;
  const closeModels=()=>{
    setModelsRequested(false);
    if(modelsOverlay.closeHash)location.hash=modelsOverlay.closeHash;
  };
  const resolved=navigation.screen;
  const characters=resolved?.kind==="characters"?resolved:undefined;
  const library=resolved?.kind==="library"?resolved:undefined;
  const nodes=resolved?.kind==="nodes"&&resolved;
  const catalogueScreen=resolved?.kind==="catalogue";
  const characterEditor=characters?.imageEditor;
  const block=resolved?.kind==="block"||resolved?.kind==="film-studio"?resolved:undefined;
  const studio=resolved?.kind==="remix"||resolved?.kind==="marketing"?resolved:undefined;
  const motion=resolved?.kind==="motion"?resolved:undefined;
  const threeD=resolved?.kind==="3d"?resolved:undefined;
  const studioRoute=route==="remix"||route==="marketing";
  const manifest=studioRoute?studio?.manifest:route==="image"?navigation?.imageWorkflow:route==="motion"?motion?.manifest:catalogue.find(m=>m.id===capabilityId);
  useEffect(()=>{if((route==="image"||studioRoute||route==="motion")&&manifest)setCapabilityId(manifest.id);},[route,manifest?.id]);
  /* The draft is set from the tab that is opening: its own earlier draft, or the picture already chosen on
     the tab being left. `imageDraft` is read once here on purpose, so it is not a dependency. */
  useEffect(()=>{if((route==="image"||studioRoute)&&manifest&&isImageCapability(manifest)){setImageDraft(imageDraftForTab(manifest,imageDraftMemory.current,imageDraft));setImageIntentKey("");}},[route,manifest?.id,manifest?.version]);
  const selectedImageIds=JSON.stringify(Object.values(imageDraft.inputs??{}).filter(Boolean).sort());
  const imageOutputIds=JSON.stringify(imageRuns.filter(run=>route==="image"&&imageTabFor(manifest?.id,route)==="create" ? imageTabFor(run.capability_id,route)==="create" && catalogue.some(m=>m.id===run.capability_id&&isImageCapability(m)) : run.capability_id===manifest?.id).flatMap(run=>run.output_ids));
  useEffect(()=>{
    if(!authorized||(route!=="image"&&!studioRoute)||!project)return;let current=true;
    void Promise.all([composerAssets(call,workspace.id,project.id,JSON.parse(selectedImageIds) as string[]),composerResultAssets(call,workspace.id,project.id,JSON.parse(imageOutputIds) as string[]).catch(e=>{if(current)fail("Your results did not load",e,"load");return [] as Asset[];})])
      .then(([assets,outputs])=>{if(current)setImageAssets(mergeAssets(assets.items,outputs).filter(asset=>asset.media_type==="image"));})
      .catch(e=>{if(current)fail("Your pictures did not load",e,"load");});
    return()=>{current=false;};
  },[authorized,route,project?.id,workspace.id,call,version,selectedImageIds,imageOutputIds]);
  useEffect(()=>{
    if(!authorized||(route!=="image"&&!studioRoute)||!project)return;let current=true;
    void call<Run[]>(workspacePath(workspace.id,`runs?projectId=${project.id}`))
      .then(runs=>{if(current)setImageRuns(feedVisibleRuns(runs,catalogue));}).catch(e=>{if(current)fail("Your results did not load",e,"load");});
    return()=>{current=false;};
  },[authorized,route,project?.id,workspace.id,call,version]);
  /* The Generate button follows these runs: while one is still working, ask again every few seconds so it frees up as soon as the result is in. */
  const imageWorking=imageRuns.some(run=>["pending","submitting","submission_unknown","queued","running","cancel_requested"].includes(run.state));
  useEffect(()=>{
    if(!imageWorking||!authorized||!project)return;let current=true;
    const timer=setInterval(()=>{void call<Run[]>(workspacePath(workspace.id,`runs?projectId=${project.id}`)).then(runs=>{if(current)setImageRuns(feedVisibleRuns(runs,catalogue));}).catch(()=>{});},3000);
    return()=>{current=false;clearInterval(timer);};
  },[imageWorking,authorized,project?.id,workspace.id,call]);
  function pickRunOn(value:string){
    if(studioRoute&&!openJutsuNav)return;
    const consent=value==="cloud"?readCloudConsent():navigationInput.cloud.consent;
    const targets=consent===navigationInput.cloud.consent?navigation.runTargets:
      resolveScreen({...navigationInput,cloud:{...navigationInput.cloud,consent}}).runTargets;
    const choice=targets.choices.find(option=>option.target===value);
    if(!choice)return;
    setCloudDialog(null);
    switch(choice.action){
      case "sign-in":setCloudSignIn(true);return;
      case "setup":setSettings("workers");return;
      case "consent":
      case "plan-required":setCloudDialog(choice.action);return;
      case "select":break;
    }
    const target=choice.target;
    if(openJutsuNav){
      setRunOn(target);
      location.hash=target==="local"?"openjutsu":"openjutsu/cloud";
      return;
    }
    if(target==="chatgpt"){
      const incoming=route==="image"?{inputs:imageDraft.inputs??{},prompt:String(imageDraft.controls.prompt??"")}:undefined;
      setRouterIncoming(incoming&&project?{...incoming,workspaceId:workspace.id,projectId:project.id}:undefined);
      setRouterImageTab("edit");
      if(route!=="imageedit")location.hash="imageedit";
    }
    if(target==="router"){
      let incoming:{inputs:Record<string,string>;prompt:string}|undefined;
      const local=cloudDraftRef.current;
      if(project&&local?.workspaceId===workspace.id&&local.projectId===project.id&&
        (videoMode==="replace"||(videoMode==="transform"&&changeChoiceFromHash(location.hash)==="person")))incoming=local;
      else if(route==="image")incoming={inputs:imageDraft.inputs??{},prompt:String(imageDraft.controls.prompt??"")};
      else if(project&&composerManifest&&route!=="audio"&&videoMode==="create"){
        try{
          const d=JSON.parse(localStorage.getItem(draftKey(user.id,workspace.id,project.id,composerManifest.id))??"null");
          if(d?.inputs)incoming={inputs:d.inputs,prompt:String(d.controls?.prompt??"")};
        }catch{}
      }
      setRouterIncoming(incoming&&project?{...incoming,workspaceId:workspace.id,projectId:project.id}:undefined);
    }
    setRunOn(target);
  }
  /* A hosted guest has no worker to add: their worker is Comfy Cloud, reached by signing in. */
  /* With no ComfyUI connected on this computer, "Connect ComfyUI" finds and connects it (OnboardingGate); the
     settings list is for changing a worker that exists. */
  function openWorkerSettings(){if(hosted){setCloudSignIn(true);return;}if(user.localSingleUser&&workspace.role==="admin"&&!workers.some(w=>w.enabled&&(w.inventory?.online!==false||workspaceMenu.settings.tabs.some(tab=>tab.id==="workers")))){setOnboardingOpen(true);return;}setSettings("workers");}
  function rememberCloudConsent(){try{localStorage.setItem(cloudConsentKey,"yes");}catch{}}
  function useCloud(){rememberCloudConsent();setCloudDialog(null);setRunOn("cloud");}
  function keepRunTarget(){setCloudDialog(null);if(!hosted)setRunOn("local");}
  /* Signing in names the credits in its own words, so it is also the yes to running on Comfy Cloud. */
  async function signedInCloud(next:CloudAccountFacts){setAccount(next);setCloudSignIn(false);rememberCloudConsent();const w=await call<Worker[]>(workspacePath(workspace.id,"workers")).catch(()=>null);if(w)setWorkers(w);setRunOn(next.canSubmit===false?"router":"cloud");}
  async function signOutCloud(){setError(null);try{await signOutOfComfy(call,workspace.id,()=>{setAccount({connected:false});setRunOn("local");});}catch(e){fail("Comfy sign-out did not finish",e,signOutCloud);}}
  /* A refusal is said by the dialog the person pressed in, and nowhere else. */
  async function createProject(name:string,description:string){setError(null);const p=await call<Project>(workspacePath(workspace.id,"projects"),"POST",{name,description:description||undefined});addProject(p);refresh();return true;}
  const imageWorkers=studio?localWorkers:runWorkers;
  const imageReadiness=manifest&&(studio&&!offline?bestWorkerReadiness(manifest,imageWorkers):statuses[manifest.id]);
  const readyImageWorkers=manifest&&isImageCapability(manifest)?imageWorkers.filter(worker=>workerReadiness(manifest,worker).state==="ready").sort((a,b)=>a.id.localeCompare(b.id)):[];
  const imageWorker=readyImageWorkers[0];
  async function queueImage(target:Catalogue[number],draft:ImageDraft,box?:string){
    if(!project||!canCreate||!isImageCapability(target))return;
    const runner=routeFor(target.id,imageWorkers);
    if(!runner)return;
    const idempotencyKey=imageIntentKey||crypto.randomUUID();setImageIntentKey(idempotencyKey);setImageBusy(true);setError(null);
    try{
      for(const body of imageRunBodies({projectId:project.id,workerId:runner.workerId,idempotencyKey,routeId:runner.routeId},target,draft)){
        const run=await postRun(call,workspace.id,body);
        setImageRuns(old=>[run,...old.filter(item=>item.id!==run.id)]);
      }
      setImageIntentKey("");refresh();if(box!==undefined)imagePrompt.sent(box);
    }catch(e){fail("The picture was not started",e,()=>latest.current.queueImage(target,draft,box));}finally{setImageBusy(false);}
  }
  async function cancelImageRun(run:Run){
    const result=await call<{state:string}>(workspacePath(workspace.id,`runs/${run.id}/cancel`),"POST");
    setImageRuns(old=>old.map(item=>item.id===run.id?{...item,state:result.state}:item));
    refresh();
  }
  async function retakeImage(run:Run){
    if(!manifest||!canCreate||imageBusy||imageIntentKey)return;
    setImageBusy(true);setError(null);
    try{
      // The lightweight run list intentionally omits invocation. Fetch the
      // durable input snapshot instead of accidentally retrying today's draft.
      const original=await call<Run>(workspacePath(workspace.id,`runs/${run.id}`));
      const target=catalogue.find(m=>m.id===original.capability_id && isImageCapability(m));
      if(original.project_id!==project?.id||!target||!original.invocation)
        throw new Error("The original run inputs are not available for this workflow.");
      const next=restoreImageRetakeDraft(target,original.invocation);
      setImageDraft(next);imageDraftMemory.current[target.id]=next;
      if(target.id!==manifest.id){setCapabilityId(target.id);location.hash=nativeWorkflowHash(target);}
      await queueImage(target,next);
    }catch(error){fail("The run was not repeated",error,()=>latest.current.retakeImage(run));}
    finally{setImageBusy(false);}
  }
  async function generateImage(draft:ImageDraft){
    if(!manifest)return;
    await queueImage(manifest,draft,String(imageDraft.controls.prompt??""));
  }
  const openJutsuNav=route==="openjutsu"?navigation:undefined;
  const openJutsuScreen=resolved?.kind==="openjutsu"?resolved:undefined;
  const openjutsuCanRunLocal=!!openJutsuNav?.runTargets.choices.some(option=>option.target==="local");
  const video=resolved.kind==="video"?resolved:undefined;
  const storyboard=resolved?.kind==="storyboard"?resolved:undefined;
  const keyframes=resolved?.kind==="keyframes"?resolved:undefined;
  const editArea=resolved?.kind==="edit-area"?resolved:undefined;
  const transform=resolved?.kind==="transform"?resolved:undefined;
  /* Swap a thing, one panel (DOC-2191): the workflows each way can use here, chosen by the manifests. */
  const swapPicksHere=swapPicks(catalogue,id=>routeFor(id));
  const makeReal=resolved?.kind==="make-real"?resolved.manifest:undefined;
  const effects=resolved?.kind==="effects"?resolved.manifest:undefined;
  const trim=resolved?.kind==="trim"?resolved:undefined;
  const explicitWorkflow=resolved?.kind==="workflow"?resolved.manifest:undefined;
  const trimExtension=trim?videoExtensionRoute(catalogue,id=>routeFor(id)):undefined;
  useEffect(()=>setExtensionWorker(trimExtension?.workerId),[trimExtension?.workerId]);
  const composerManifest=makeReal??effects??motion?.manifest??(video&&catalogue.find(m=>m.id===video.workflowId));
  // FotoField's models come from the task router and manifest `provides` (src/image/editor/edit-routes.ts).
  const fotoField=fotoFieldRoutes(catalogue,id=>routeFor(id)),editRoute=fotoField.edit;
  const editScreen=resolved?.kind==="imageedit"||resolved?.kind==="fotofield"?resolved:undefined;
  const readyManifests=catalogue.filter(m=>statuses[m.id]?.state==="ready"),readyImages=(studio?catalogue.filter(m=>localReady.has(m.id)):readyManifests).filter(isImageCapability),shownImages=catalogue.filter(m=>m.coverage.local==="implemented"&&isImageCapability(m)),readyEdit=readyManifests.some(isMaskedEdit);
  const chatgpt=resolved?.kind==="chatgpt"?resolved:undefined;
  const routerScreen=resolved.kind==="router"?resolved:undefined;
  const linkedImage=chatgpt?.assetId??routerScreen?.assetId;
  const incoming:{inputs:Record<string,string>;prompt:string}|undefined=linkedImage
    ?{inputs:routerScreen?.feature==="image-to-3d"?{image:linkedImage}:{source_image:linkedImage},prompt:""}:
    routerIncoming?.workspaceId===workspace.id&&routerIncoming.projectId===project?.id?routerIncoming:undefined;
  const imageTabs=navigation.imageTabs;
  const imageTab=resolved?.kind==="image"?resolved.tab:imageTabFor(manifest?.id,route);
  const imagePrompt=useImagePromptDraft(call,route==="image"&&project&&canCreate?{workspaceId:workspace.id,projectId:project.id,place:`image.${imageTab}`}:undefined,project?.id,manifest,setImageDraft,imageDraftMemory);
  const videoTabs=navigation.videoTabs;
  const projectTabs=navigation.projectTabs;
  function openProjectTab(id:string){
    const tab=projectTabs?.items.find(item=>item.id===id);
    if(tab)location.hash=tab.href;
  }
  const intentModels:IntentModels={images:readyImages,ready:readyManifests,active:manifest,activeReady:!!manifest&&statuses[manifest.id]?.state==="ready",preferred:undefined};
  const intentAvailable={...intentModelsReady(intentModels,!!intentReference),edit:readyEdit,trim:trimReady,storyboard:!!project&&canCreate,audio:audioReady,"3d":workspaceMenu.threeD.tools.some(tool=>tool.id==="image")};
  const choose=(id:string)=>{const press=workflowPress(catalogue,id);if(!press)return;const {workflow:selected}=press;setCapabilityId(id);if(isImageCapability(selected))setImageDraft(defaultImageDraft(selected));setVideoMode(videoWorkflowMode(selected));location.hash=press.hash;};
  /** A workflow picked on the video screen takes its place in the address, so reload and back keep it. */
  const chooseWorkflow=(id:string)=>{
    setCapabilityId(id);
    if(motion)location.hash="motion/"+id;
    else if(route==="video"&&(videoMode==="create"||videoMode==="effects"||videoMode==="workflow"))location.hash=videoWorkflowHash(id);
  };
  /** An All tools card opens its screen: a task that names one workflow selects it, every other card starts from that screen's default. */
  const openStartTask=(task:StartTask)=>{
    const target=task.workflow?routeFor(task.workflow):undefined;setCapabilityId(target?.manifest.id??"");location.hash=task.href.slice(1);};
  function openCharacterImages(record:CharacterRecord,target:Catalogue[number],projectId:string){
    try{
      const draft=imageDraftMemory.current[target.id]??defaultImageDraft(target);
      const next=addCharacterReferences(target,draft,record,projectId);
      imageDraftMemory.current[target.id]=next;
      setImageDraft(next);
      setImageIntentKey("");
      setRunOn("local");
      setCapabilityId(target.id);
      location.hash=nativeWorkflowHash(target);
    }catch(error){return (error as Error).message;}
  }
  function useImageInStoryboard(target:Project,assetId:string){
    setStoryboardImage({workspaceId:workspace.id,projectId:target.id,assetId});
    setVideoMode("storyboard");
    location.hash="video/storyboard";
  }
  async function useImageInVideo(assetId:string){
    if(!project||!canCreate)return;
    const selected=routeImageToVideoDraft(readyManifests.filter(isCreateVideoWorkflow),catalogue.filter(m=>m.coverage.local==="implemented"&&isCreateVideoWorkflow(m))),target=selected?.pack;
    const again=()=>latest.current.useImageInVideo(assetId),title="The picture was not added to video";
    if(!target||!selected){fail(title,new Error("An image-to-video workflow is required to use this image."),again);return;}
    setError(null);
    try{
      const asset=await call<Asset>(workspacePath(workspace.id,`assets/${assetId}`));
      if(asset.project_id!==project.id||asset.media_type!=="image"||!asset.content_type.startsWith("image/"))throw new Error("Choose a generated image in this project.");
      const key=draftKey(user.id,workspace.id,project.id,target.id);
      if(sessionStorage.getItem(`${key}:intent`)||localStorage.getItem(`${key}:intent`))throw new Error("Resolve the pending video submission before changing its source image.");
      const draft=restoreDraft(target,JSON.parse(localStorage.getItem(key)??"null"));
      draft.inputs[selected.inputId]=assetId;delete draft.elementInputs[selected.inputId];
      if(!String(draft.controls.prompt??"").trim())draft.controls.prompt="Animate this shot with subtle natural movement.";
      localStorage.setItem(key,JSON.stringify(draft));setCapabilityId(target.id);setVideoMode("create");location.hash=videoWorkflowHash(target.id);
    }catch(e){fail(title,e,again);}
  }
  /* "Try again" runs today's version of the press, so a repeated submit keeps its idempotency key. */
  const latest=useRef({} as {queueImage:typeof queueImage;retakeImage:typeof retakeImage;useImageInVideo:typeof useImageInVideo;recheck?:()=>unknown});
  latest.current={...latest.current,queueImage,retakeImage,useImageInVideo};
  const prefill=(target:Catalogue[number],text:string)=>prefillComposer({userId:user.id,workspaceId:workspace.id,projectId:project?.id},target,text);
  function runIntent(target:Exclude<IntentTarget,"unknown">,typed="",reference=intentReference){
    const text=typed.trim();if(!text)return;
    const choice=chooseIntent(target,intentModels,reference??undefined),ref=(port:string)=>({port,assetId:reference!.id});
    if(choice.kind==="open"&&choice.target==="3d"){location.hash=`3d/image${reference?`/auto/${reference.id}`:""}`;return;}
    if(choice.kind==="open"&&choice.target==="storyboard"){
      if(!project||!canCreate)return;
      if(text.length>4000){setIntentReferenceError("Keep the storyboard idea under 4,000 characters.");return;}
      if(storyboardIdea||storyboardImage){setIntentReferenceError("Finish the pending storyboard handoff first.");return;}
      if(reference&&(reference.project_id!==project.id||reference.media_type!=="image"||!reference.content_type.startsWith("image/"))){setIntentReferenceError("Choose an image from this project.");return;}
      setStoryboardIdea({workspaceId:workspace.id,projectId:project.id,text});
      if(reference)setStoryboardImage({workspaceId:workspace.id,projectId:project.id,assetId:reference.id});
      setVideoMode("storyboard");location.hash="video/storyboard";setIntentReference(null);setIntentReferenceError("");return;
    }
    if(reference){
      if(!project||!canCreate)return;
      try{
        if(target==="image"&&(imageIntentKey||imageBusy))throw new Error("Resolve the pending image request first.");
        if(choice.kind==="image-reference"){
          const selected=choice.capability,draft=imageDraftMemory.current[selected.id]??defaultImageDraft(selected);
          const next=intentDraft(draft,text,String(defaultImageDraft(selected).controls.prompt??""),ref(choice.port));
          imageDraftMemory.current[selected.id]=next;setImageDraft(next);setImageIntentKey("");setRunOn("local");setCapabilityId(selected.id);location.hash=nativeWorkflowHash(selected);setIntentReference(null);setIntentReferenceError("");return;
        }
        if(choice.kind==="video-reference"){
          const selected=choice.capability,key=draftKey(user.id,workspace.id,project.id,selected.id);
          if(sessionStorage.getItem(`${key}:intent`)||localStorage.getItem(`${key}:intent`))throw new Error("Resolve the pending video request first.");
          const next=intentDraft(restoreDraft(selected,JSON.parse(localStorage.getItem(key)??"null")),text,String(defaultDraft(selected).controls.prompt??""),ref(choice.port));
          localStorage.setItem(key,JSON.stringify(next));setRunOn("local");setCapabilityId(selected.id);setVideoMode("create");location.hash="video";setIntentReference(null);setIntentReferenceError("");return;
        }
        throw new Error(choice.kind==="missing"?choice.reason:"Choose Image or Video to use this image reference.");
      }catch(e){setIntentReferenceError((e as Error).message);return;}
    }
    if(target==="image-edit"){
      if(imageIntentKey||imageBusy){setIntentReferenceError("Resolve the pending image request first.");return;}
      if(choice.kind!=="image-edit")return;const selected=choice.capability;
      try{
        const draft=imageDraftMemory.current[selected.id]??defaultImageDraft(selected),next=intentDraft(draft,text,String(defaultImageDraft(selected).controls.prompt??""));
        imageDraftMemory.current[selected.id]=next;setImageDraft(next);setImageIntentKey("");setRunOn("local");setCapabilityId(selected.id);location.hash=nativeWorkflowHash(selected);setIntentReferenceError("");
      }catch(e){setIntentReferenceError((e as Error).message);}return;
    }
    if(choice.kind==="image"){const c=choice.capability,d=defaultImageDraft(c);d.controls.prompt=text;setCapabilityId(c.id);setImageDraft(imageDraftMemory.current[c.id]=d);setImageIntentKey("");location.hash="image";void queueImage(c,d);return;}
    if(choice.kind==="video"){prefill(choice.capability,text);setCapabilityId(choice.capability.id);setVideoMode("create");location.hash="video";return;}
    if(choice.kind==="motion"){prefill(choice.capability,text);setCapabilityId(choice.capability.id);location.hash="motion";return;}
    if(choice.kind==="edit"){if(choice.capability)prefill(choice.capability,text);setVideoMode("edit");location.hash="video/edit";return;}
    if(target==="trim"&&trimReady){setVideoMode("trim");location.hash="video";return;}
    if(target==="audio"&&audioReady){location.hash="audio";}
  }
  const recheck=useCallback(async()=>{setChecking(true);setError(null);try{
    const result=await refreshWorkerInventory(workers,workspace.role==="admin",w=>call(workspacePath(workspace.id,`workers/${w.id}/probe`),"POST"),()=>call<Worker[]>(workspacePath(workspace.id,"workers")));
    setWorkers(result.workers);if(result.probeError)fail("ComfyUI was not checked",result.probeError,()=>latest.current.recheck?.());
  }catch(e){setWorkers([]);fail("ComfyUI was not checked",e,()=>latest.current.recheck?.());}finally{setChecking(false);}},[workers,call,workspace.id,workspace.role,fail]);
  latest.current.recheck=recheck;
  const allWorkflows={label:"All workflows",onSelect:()=>{location.hash="catalogue";}};
  const importWorkflows={label:"Add workflows from Comfy",onSelect:()=>{location.hash="nodes";}};
  const menuFooter=(footer:typeof workspaceMenu.videoFooter)=>footer==="catalogue"?allWorkflows:footer==="import"?importWorkflows:undefined;
  const videoMenu:NonNullable<NavItem["menu"]>={
    features:workspaceMenu.video.map(({id,title,text,href})=>{
      const Icon=VIDEO_MENU_ICONS[id]??Sparkles;
      return {id,title,text,icon:<Icon size={18}/>,onSelect:()=>{
        if(id==="create")setCapabilityId("");
        location.hash=href;
      }};
    }),
    models:catalogue.filter(m=>workspaceMenu.videoWorkflows.includes(m.id)).map(m=>({
      id:m.id,icon:<Sparkles size={18}/>,title:menuTitle(m),text:capabilityPurpose(m),
      ...(isImported(m.id)?{hint:importedHint(m)}:{}),onSelect:()=>choose(m.id),
    })),
    footer:menuFooter(workspaceMenu.videoFooter),
  };
  const threeDMenu:NavItem["menu"]=workspaceMenu.threeD.canOpenMenu?{
    features:workspaceMenu.threeD.tools.map(({id,title,text,href})=>({id,icon:<Box size={18}/>,title,text,onSelect:()=>{location.hash=href;}})),
    /* Imported 3D workflows open in the general workflow screen, which runs any app and shows its model. */
    models:workspaceMenu.threeD.workflows.map(({manifest:m,href})=>({id:m.id,icon:<Box size={18}/>,title:menuTitle(m),text:capabilityPurpose(m),
      hint:m.inputs.some(p=>p.type==="image")?"image to 3d":"text to 3d",onSelect:()=>{location.hash=href;}})),
  }:undefined;
  const imageMenu:NonNullable<NavItem["menu"]>={
    features:workspaceMenu.image.map(({id,title,text,action})=>({
      id,title,text,icon:id==="fotofield"?<Palette size={18}/>:<ImageIcon size={18}/>,
      onSelect:()=>{
        switch(action.kind){
          case "open":location.hash=action.href;break;
          case "create":setCapabilityId(action.workflowId);location.hash="image";break;
          case "router":setRouterImageTab(action.tab);location.hash="image";break;
          case "workflow":choose(action.workflowId);break;
        }
      },
    })),
    models:catalogue.filter(m=>workspaceMenu.imageWorkflows.includes(m.id)).map(m=>({
      id:m.id,icon:<Sparkles size={18}/>,title:menuTitle(m),text:capabilityPurpose(m),
      ...(isImported(m.id)?{hint:importedHint(m)}:{}),onSelect:()=>choose(m.id),
    })),
    footer:menuFooter(workspaceMenu.imageFooter),
  };
  /* The 3D menu shows its entries as rows by function (FunctionMenu); "All workflows" opens the full list. */
  if(threeDMenu)threeDMenu.groups=groupMenu("3d",[...threeDMenu.features,...threeDMenu.models]);
  /* Video and Image stay in the top bar; inside each, the rows are the tools (tool-menus.ts mediumMenus): tasks in
     plain words, plus the screens that are no task. Model workflows are chosen inside the tools, or via All workflows. */
  const byMedium=mediumMenus(workspaceMenu.tools,id=>{const task=workspaceMenu.tools.find(item=>item.id===id);if(task)openStartTask(task);},[
    ...videoMenu.features.filter(entry=>entry.id==="trim"||entry.id==="openjutsu").map(entry=>({...entry,medium:"video" as const,row:"change"})),
    ...imageMenu.features.filter(entry=>entry.id!=="create-image"&&entry.id!=="fotofield").map(entry=>({...entry,medium:"image" as const,row:imageEntryTool(entry.id)}))]);
  videoMenu.groups=byMedium.video;
  const section=sectionOf(route);
  /* 3D has no top-bar entry of its own: its rows stand under the Image menu's, the other way to make a picture of a thing. */
  imageMenu.groups=[...byMedium.image,...(threeDMenu?.groups??[])];
  const simple=navigation.layout!=="studio",workspaceBar=!catalogueScreen&&!nodes&&section!=="3d"&&!simple;
  /* Which places show, and which one is lit, is the navigation model's (rule 19). */
  const PLACE:Record<PlaceId,NavItem>={
    home:{label:"Home",href:"#make",icon:<House size={20}/>},
    image:{label:"Image",href:"#image",menu:imageMenu,icon:<ImageIcon size={20}/>},
    video:{label:"Video",href:"#video",menu:videoMenu,icon:<Clapperboard size={20}/>},
    audio:{label:"Audio",href:"#audio"},
    canvas:{label:"Canvas",href:"#canvas",icon:<Workflow size={20}/>},
    library:{label:"Library",href:"#library",icon:<LibraryIcon size={20}/>},
  };
  useDensity();
  /* While the server is away the problem bar already states the cause, so the body waits quietly. */
  const waiting=offline||!authorized||(!!error?.load&&!catalogue.length);
  const fallbackNext=resolved.kind==="missing"&&!waiting?resolved.next:undefined;
  const fallbackTitle=waiting?(hosted?"Loading":"Waiting for the team server"):resolved.kind==="missing"?resolved.title:"Checking what this computer can run";
  const fallbackText=resolved.kind==="missing"&&!waiting?resolved.text:undefined;
  async function savePreviewCrop(file:File){
    if(!canCreate||!project)throw new Error("Choose a project with creator access to save a crop.");
    const asset=await uploadAsset(call,workspace.id,project.id,file);
    refresh();return {src:`/api/v1${workspacePath(workspace.id,`assets/${asset.id}/content`)}`,name:asset.name};
  }
  /* Change a video is one screen: the panel and the results pane beside it stay, only the tool body swaps
     inside them, and the pane keeps showing the runs of the tool that is open. */
  const changeScreen=(target:Project,tool:"person"|"swap"|"edit",body:ReactNode)=>{
    const capabilities=tool==="person"?["scail2-character-replace","local-jutsu-replace","openjutsu-h3-swap",...CLOUD_REPLACE_MODELS]:[];
    return <div className="cf-production"><Panel>{body}</Panel><ProductionContent><TeamRuns examples="video" workspace={workspace} project={target} call={call} canEdit={canCreate} authorized={authorized} version={version} user={user} hero={latest=><ToolHero latest={latest} kind={tool==="person"?"replace":tool} workflowId={tool==="person"?replaceRoute?.manifest.id:undefined}/>} titles={catalogueTitles(catalogue)} capabilityId={capabilities} feed={feedScope(catalogue,"video",capabilities)}/></ProductionContent></div>;
  };
  /** The project asset behind a preview. A preview that is not in the project yet is imported first. */
  async function mediaAssetId(source:{src:string;name:string}):Promise<string>{
    if(!canCreate||!project)throw new Error("Choose a project with creator access to use media.");
    const url=new URL(source.src,location.href),prefix=`/api/v1${workspacePath(workspace.id,"assets/")}`;
    const known=url.origin===location.origin&&url.pathname.startsWith(prefix)?url.pathname.slice(prefix.length).match(/^([^/]+)\/content$/)?.[1]:undefined;
    if(known)return known;
    if(url.origin!==location.origin&&url.protocol!=="blob:")throw new Error("Import this media into the project before using it.");
    const response=await fetch(source.src);if(!response.ok)throw new Error("Could not read this preview.");
    const blob=await response.blob();const asset=await uploadAsset(call,workspace.id,project.id,new File([blob],source.name,{type:blob.type}));refresh();return asset.id;
  }
  async function editPreview(source:MediaEditSource){
    try{
      const id=await mediaAssetId(source);
      if(source.mediaType==="video"){setVideoMode("trim");location.hash=`video/trim/${id}`;}
      else {
        if(source.intent==="annotate")sessionStorage.setItem(annotationStorageKey(workspace.id,id),JSON.stringify(imageAnnotationsSchema.parse(source.annotations)));
        if(source.returnKey)beginReferenceEdit({slotKey:source.returnKey,workspaceId:workspace.id,sourceAssetId:id,returnHash:location.hash});
        location.hash=`imageedit/${id}${source.intent==="annotate"?"/annotate":source.intent==="modify"?"/modify":""}`;
      }
    }catch(cause){fail("The picture was not opened",cause);throw cause;}
  }
  /** Fills a tool's draft with a picture or clip and tells an open composer to take it; the tool's screen then shows it. */
  function presetTool(target:Catalogue[number],inputs:Record<string,string>,controls:Record<string,string|number|boolean>={}){
    if(!project)throw new Error("Choose a project first.");
    const key=draftKey(user.id,workspace.id,project.id,target.id);
    if(sessionStorage.getItem(`${key}:intent`)||localStorage.getItem(`${key}:intent`))throw new Error("Finish or resolve the pending request in that tool first.");
    const draft=restoreDraft(target,JSON.parse(localStorage.getItem(key)??"null"));
    Object.assign(draft.inputs,inputs);for(const port of Object.keys(inputs))delete draft.elementInputs[port];Object.assign(draft.controls,controls);
    localStorage.setItem(key,JSON.stringify(draft));window.dispatchEvent(new CustomEvent("cf-draft-preset",{detail:key}));
  }
  /* Where a picture or clip can go from the full view. A tool that is not ready here is never offered (rule 26). */
  const mediaTools=(media:{src:string;name:string;mediaType:"image"|"video";threadId?:string}):MediaToolSet|undefined=>{
    if(!project)return undefined;
    const image=media.mediaType==="image";
    const animateTarget=canCreate&&image?routeImageToVideo(readyManifests.filter(isCreateVideoWorkflow)):undefined;
    const motionTarget=selectTransformManifest(catalogue,statuses,"motion"),restyleTarget=selectTransformManifest(catalogue,statuses,"restyle");
    const motionReady=canCreate&&!!motionTarget&&statuses[motionTarget.id]?.state==="ready"&&motionTarget.category==="motion",restyleReady=canCreate&&!!restyleTarget&&statuses[restyleTarget.id]?.state==="ready"&&capabilitySurface(restyleTarget)==="video-effect";
    const send=(target:Catalogue[number],port:string,hash:string,mode?:typeof videoMode)=>async()=>{
      const id=await mediaAssetId(media);presetTool(target,{[port]:id});setCapabilityId(target.id);if(mode)setVideoMode(mode);location.hash=hash;
    };
    const animate=animateTarget?send(animateTarget.pack,animateTarget.inputId,videoWorkflowHash(animateTarget.pack.id),"create"):undefined;
    const swapFirst=canCreate&&image&&objectSwapLocal&&statuses[objectSwapLocal.id]?.state==="ready"&&objectSwapLocal.inputs.some(port=>port.id==="first_frame")?objectSwapLocal:undefined;
    const toMotion=motionReady?send(motionTarget!,image?"start_image":"motion_video","video/transform/motion","transform"):undefined;
    const openIn:NonNullable<MediaToolSet["openIn"]>=[...canCreate&&image?pipelineChoices({asset:()=>mediaAssetId(media),catalogue,ready:readyManifests,workers:localWorkers,call,workspaceId:workspace.id,projectId:project.id}):[],
      ...(animate&&animateTarget?[{id:"animate",label:"Make a video",note:"Image to video",icon:<Video size={16}/>,run:animate}]:[]),
      ...(swapFirst?[{id:"swap-first-frame",label:"Swap a thing",note:"As the first frame",icon:<Sparkles size={16}/>,run:send(swapFirst,"first_frame","video/transform/swap","transform")}]:[]),
      ...(toMotion?[{id:"motion",label:"Motion transfer",note:image?"As the character picture":"As the driving video",icon:<Footprints size={16}/>,run:toMotion}]:[]),
      ...(!image&&restyleReady?[{id:"restyle",label:"Restyle",note:"As the source clip",icon:<Palette size={16}/>,run:send(restyleTarget!,"source_video","video/transform/restyle","transform")}]:[]),
    ];
    const known=(()=>{try{const url=new URL(media.src,location.href);return url.origin===location.origin&&url.pathname.startsWith(`/api/v1${workspacePath(workspace.id,"assets/")}`)?url.pathname.slice(`/api/v1${workspacePath(workspace.id,"assets/")}`.length).match(/^([^/]+)\/content$/)?.[1]:undefined;}catch{return undefined;}})();
    const imageActions=canCreate&&image?imageUpscaleActions(readyManifests,imageWorkers,()=>pictureSize(known?assetUrl(workspace.id,known):media.src),async(model,megapixels)=>{
      const id=await mediaAssetId(media),picture=await pictureSize(assetUrl(workspace.id,id));
      for(const body of upscaleRunBodies(model,imageWorkers,{assetId:id,projectId:project.id,threadId:media.threadId,picture,megapixels}))
        await call<Run>(workspacePath(workspace.id,"runs"),"POST",body);
      refresh();
    }):{};
    const upscaleTarget=canCreate&&!image?roleCandidates("upscale","upscale",catalogue).find(m=>roleOf(m)?.option==="fast"&&!!routeFor(m.id)):undefined;
    const upscale=upscaleTarget?async()=>{
      const id=await mediaAssetId(media),runner=routeFor(upscaleTarget.id,runWorkers);
      if(!runner)throw new Error("Upscaling is not ready on this computer.");
      const body={projectId:project.id,workerId:runner.workerId,idempotencyKey:crypto.randomUUID(),capabilityId:upscaleTarget.id,version:upscaleTarget.version,routeId:runner.routeId,inputs:{source_video:id},controls:{scale:2,color_fix:"none",decoder:"flashdecoder",kernels:"fast",seed:42},audioPolicy:"preserve"};
      await call<Run>(workspacePath(workspace.id,"runs"),"POST",media.threadId?{...body,threadId:media.threadId}:body);refresh();
    }:undefined;
    return {
      ...(animate?{animate}:{}),
      ...(openIn.length?{openIn}:{}),
      ...(image&&toMotion?{reference:[{id:"motion",label:"Motion transfer",note:"As the character picture",icon:<Footprints size={16}/>,run:toMotion}]}:{}),
      ...(upscale?{upscale}:imageActions),
      ...(known?{downloadHref:assetUrl(workspace.id,known,true),place:mediaPlace({call,workspaceId:workspace.id,assetId:known,here:media.threadId,onProject:setProjectId})}:{}),
      ...(known?{generation:mediaGeneration({workspaceId:workspace.id,assetId:known,call,catalogue,workers,recreate:canCreate?run=>recreate(run):undefined})}:{}),  // details always show (media-generation.ts)
    };
  };
  /* Restore a finished run's recorded inputs and settings in its original tool.
     Multi-step tools without a complete draft mapping offer no recreate action. */
  const recreatePlace=(m:Catalogue[number])=>{
    if(m.id===VIDEO_REFRAME_ID)return {hash:VIDEO_REFRAME_HASH,mode:"transform" as const};
    if(isOpenJutsuAdvanced(m.id)||isOpenJutsuSingleSwap(m.id))return {hash:`openjutsu/${m.id}`,mode:"transform" as const};
    if(m.category==="motion")return {hash:"video/transform/motion",mode:"transform" as const};
    if(isMaskedEdit(m))return undefined;
    const surface=capabilitySurface(m);
    if(surface==="video-effect")return {hash:"video/transform/restyle",mode:"transform" as const};
    if(isFlashVideoCreate(m.id)||surface==="video-enhance")return {hash:videoWorkflowHash(m.id),mode:"create" as const};
    /* Every other workflow has its own setup page, which reads the same draft. */
    return {hash:`workflow/${m.id}`,mode:undefined};
  };
  /* Reopens a run's tool with its inputs and settings; `override` changes settings (the smaller out-of-memory retry may reopen a failed run). */
  const reopen=(run:Run,override?:Record<string,string|number|boolean>)=>{
    if(!canCreate||!project||run.state!=="succeeded"&&!override||!run.invocation)return undefined;
    const target=catalogue.find(m=>m.id===run.capability_id);
    /* Opening the setup needs no ready worker: the tool itself says what is missing before it can run. */
    if(!target)return undefined;
    /* The library shows every project's results: a run from another project switches to that project first. */
    if(run.project_id!==project.id&&!projects.some(item=>item.id===run.project_id))return undefined;
    const intoProject=()=>{if(run.project_id!==project.id)setProjectId(run.project_id);};
    if(isImageCapability(target))return ()=>{
      intoProject();
      const recorded=Object.fromEntries(Object.entries(run.invocation!.controls).filter(([id,value])=>["string","number","boolean"].includes(typeof value)&&target.controls.some(control=>control.id===id))) as ImageDraft["controls"];
      const inputs=Object.fromEntries(Object.entries(run.invocation!.inputs).filter(([id,value])=>typeof value==="string"&&value&&target.inputs.some(port=>port.id===id)));
      const presetId=(run.invocation as typeof run.invocation & {presetId?:string}).presetId;
      const draft={...defaultImageDraft(target),controls:{...defaultImageDraft(target).controls,...recorded,...override},inputs,...(presetId&&target.presets.some(preset=>preset.id===presetId)?{presetId}:{})};
      imageDraftMemory.current[target.id]=draft;setImageDraft(draft);setImageIntentKey("");setCapabilityId(target.id);location.hash=nativeWorkflowHash(target);
    };
    const place=recreatePlace(target),invocation=run.invocation;
    if(!place)return undefined;
    return ()=>{
      const inputs=Object.fromEntries(Object.entries(invocation.inputs).filter(([port,id])=>typeof id==="string"&&id&&target.inputs.some(item=>item.id===port)));
      const controls=Object.fromEntries(Object.entries(invocation.controls).filter(([id,value])=>["string","number","boolean"].includes(typeof value)&&target.controls.some(control=>control.id===id))) as Record<string,string|number|boolean>;
      try{presetTool(target,inputs,{...controls,...override});}catch(cause){fail("The settings were not copied",cause);return;}
      intoProject();
      setCapabilityId(target.id);if(place.mode)setVideoMode(place.mode);location.hash=place.hash;
    };
  };
  const recreate:RecreateRun=run=>reopen(run);
  const rescue:RescueRun=run=>{
    const target=catalogue.find(m=>m.id===run.capability_id),smaller=target&&run.invocation&&isOutOfMemory(run.error)?smallerRun(target.controls,run.invocation.controls):undefined;
    const go=smaller&&reopen(run,smaller.controls);return smaller&&go?{changes:smaller.changes,go}:undefined;
  };
  const recreateMedia:RecreateMedia=request=>{
    let setup:Exclude<typeof request,{example:unknown}>|undefined;
    if("example" in request){
      const {example}=request,implemented=(m:Catalogue[number])=>m.coverage.local==="implemented";
      const target=example.kind==="image"?["qwen-image-21-edit","fibo2-edit","flux2-klein-edit"].map(id=>catalogue.find(m=>m.id===id&&implemented(m))).find(m=>!!m&&isImageCapability(m)):selectTransformManifest(catalogue,statuses,"restyle");
      const port=target?.inputs.find(item=>item.type===example.kind)?.id;
      if(target&&port)setup={capabilityId:target.id,inputs:{[port]:{src:example.src,name:example.name}}};
    }else setup=request;
    const target=setup&&catalogue.find(m=>m.id===setup.capabilityId);
    /* The clip editor is no workflow: the clip goes into the project and the editor opens on it, here and online. */
    if(setup?.capabilityId==="trim"&&canCreate&&project){
      const clip=Object.values(setup.inputs)[0];
      return clip?async()=>{location.hash=`#video/trim/${await mediaAssetId(clip)}`;}:undefined;
    }
    /* The website offers no Recreate for a screen it cannot open. */
    const opens=(hash:string)=>!hosted||resolveScreen({...navigationInput,hash:"#"+hash.replace(/^#/,"")}).screen.kind!=="missing";
    /* Online, local workflows are listed but cannot run: an example with a cloud recipe opens the cloud tool with the
       same files and prompt instead. */
    if(hosted&&canCreate&&project&&setup?.cloud){
      const cloud=setup.cloud;
      return async()=>{
        const inputs:Record<string,string>={};
        for(const [port,media] of Object.entries(cloud.inputs))inputs[port]=await mediaAssetId(media);
        setRouterIncoming({workspaceId:workspace.id,projectId:project.id,inputs,prompt:cloud.prompt});location.hash=cloud.hash;
      };
    }
    if(!canCreate||!project||!setup||!target)return undefined;
    const image=isImageCapability(target),place=image?undefined:recreatePlace(target),files=setup.inputs,controls=setup.controls??{};
    if(!image&&!place||!opens(image?nativeWorkflowHash(target):place!.hash))return undefined;
    return async()=>{
      const inputs:Record<string,string>={};
      for(const [port,media] of Object.entries(files))if(target.inputs.some(item=>item.id===port))inputs[port]=await mediaAssetId(media);
      if(image){
        const base=defaultImageDraft(target),draft={...base,controls:{...base.controls,...Object.fromEntries(Object.entries(controls).filter(([id])=>target.controls.some(control=>control.id===id)))} as ImageDraft["controls"],inputs};
        imageDraftMemory.current[target.id]=draft;setImageDraft(draft);setImageIntentKey("");setCapabilityId(target.id);location.hash=nativeWorkflowHash(target);return;
      }
      presetTool(target,inputs,controls);setCapabilityId(target.id);if(place!.mode)setVideoMode(place!.mode);location.hash=place!.hash;
    };
  };
  const composerProps={catalogue,user,workspace,call,canQueue:canCreate,authorized,onQueued:refresh,
    onWorkerSettings:openWorkerSettings,onModels:openModels,onRunLocal:hosted?undefined:()=>setRunOn("local")};
  /** OpenJutsu, and Change › Replace character (`top` = the Change switcher, choices stay under `#video/transform/person`). */
  function renderOpenJutsu(project:Project,screen:Extract<ResolvedScreen,{kind:"openjutsu"}>["selection"],top?:ReactNode){
    if(screen.kind==="composer"){
      return <TeamComposer key={`${project.id}:${screen.manifest.id}`} top={top} manifest={screen.manifest} {...composerProps}
        modelChoice={{title:top?"Replace character":"OpenJutsu",subtitle:screen.subtitle,options:screen.options}}
        onCapability={id=>{location.hash=id===replaceRoute?.manifest.id?"openjutsu/multi":`${top?"video/transform/person":"openjutsu"}/${id}`;}}
        project={project} workers={localWorkers}/>;
    }
    if(screen.kind==="experimental"){
      const back=<LinkButton variant="ghost" href="#openjutsu">Back to OpenJutsu</LinkButton>;
      if(!replaceRoute)return <Page narrow><EmptyState title="Multiple-character workflow is not ready"
        text="Check SCAIL-2 and its required models on this computer." action={back}/></Page>;
      return changeScreen(project,"person",<ReferenceReplacePanel key={`${project.id}:multi-character`} top={back}
        workspace={workspace} project={project} workerId={replaceRoute.workerId}
        call={call} canEdit={canCreate} onChanged={refresh}/>);
    }
    return <CloudRenderStudio key={`${workspace.id}:${project.id}:openjutsu`} feature="openjutsu"
      workspace={workspace} project={project} user={user} hosted={hosted} connection={navigation.connection} call={call} version={version} canEdit={canCreate}
      onQueued={refresh} onSettings={()=>hosted?setCloudSignIn(true):setSettings("account")}
      onLocal={()=>{setRunOn("local");location.hash=openjutsuCanRunLocal?"openjutsu":"video";}}/>;
  }

  /* A screen whose content fills the work area declares it on its page, and the WorkspaceBar reads only that
     declaration (rule 35), so no DS rule keeps a list of screen names. Reading pages stay capped. */
  const runOnControl=navigation.runPicker&&<TeamChoice label="Run on"
    display={navigation.runPicker.display} value={navigation.runTargets.selected} options={navigation.runPicker.options} onChange={pickRunOn}/>;

  /* Only one settings pill in the top bar: Run on is the job target; the workspace picker duplicated it on
     wide screens. Workspaces stay reachable from the account menu. */
  const workspaceControl=!runOnControl&&workspaceMenu.topBar.workspacePicker&&<div className="cf-workspace-picker">
    <TeamChoice label="Workspace" prefix={false} variant="pill" display={workspace.name} value={workspace.id} onChange={onWorkspace}
      options={workspaces.map(w=>({value:w.id,label:w.name,note:w.role}))}/>
  </div>;
  const jobs=workspaceMenu.topBar.jobs&&<JobQueueIndicator version={version} workspace={workspace} call={call} authorized={authorized} titles={catalogueTitles(catalogue)} onOpenRun={run=>{setProjectId(run.project_id);location.hash=`library/runs/${run.id}`;}}/>;
  const screenAccess={workspace,call,canEdit:canCreate};
  const studioAccess={...screenAccess,user,authorized};
  const inProject=(render:(project:Project)=>ReactNode)=>()=>project&&render(project);
  const page=(children:ReactNode,layout?:"fill"|"workspace",hero?:HeroKind)=>(
    <div className="cf-team__body">
      <section className={`cf-team__content ds-page${layout?` ds-page--${layout}`:""}`}>
        {/* Compact (rule 55): this banner sits above the panel, not beside it, so at full height it pushed the Scenes
            panel and its buttons below a 900 px window. */}
        {hero&&<div className="cf-team__pagehero"><ToolHero kind={hero} compact/></div>}
        {children}
      </section>
    </div>
  );
  const bare=catalogueLoaded&&!localWorkers.some(w=>w.enabled),me={viewer:workspace.role==="viewer",admin:workspace.role==="admin",canQueue:canCreate,guest:hosted,onConnect:openWorkerSettings};
  const setupStep=bare?<ImageSetupStep {...me}/>:undefined;
  const renderRecovery=inProject(()=><div className="cf-team__body">
    <section className="cf-team__content"><Page narrow>{workspaceAudience!=="local"&&appOnlyTool(routeHash)?<AppOnly tool={appOnlyTool(routeHash)!}/>:<RecoveryScreen {...me} noEngine={bare} title={fallbackTitle} text={fallbackText} next={fallbackNext}/>}</Page></section>
  </div>);
  const renderBlock=inProject(project=>block&&page(<BlockWorkspace screen={block} key={project.id} workspace={workspace} project={project} call={call}
    canCreate={canCreate} onQueued={refresh} onWorkerSettings={openWorkerSettings} depthRoute={id=>routeFor(id,localWorkers)}
    presetTool={presetTool} onTarget={setRunOn}
    onRouter={(id,prompt)=>setRouterIncoming({workspaceId:workspace.id,projectId:project.id,inputs:{source_video:id},prompt})}/>,"fill"));
  const renderEdit=inProject(project=>editScreen&&page(<ImageEditor key={`${user.id}:${workspace.id}:${project.id}:${editScreen.assetId??""}`}
    openAssetId={editScreen.assetId} openEntry={editScreen.entry} userId={user.id} freeInput={false} hosted={hosted}
    {...screenAccess} project={project} authorized={authorized}
    {...fotoField} partGridWorkerId={dropRoute("parts",readyManifests,workers)?.workerId} dropContext={{ready:readyManifests,workers}} onOpenModels={openModels}
    onExitSubjectRelight={()=>{location.hash=`imageedit/${editScreen.kind==="fotofield"?"layers/":""}${editScreen.assetId??""}/modify`;}}/>,"workspace"));
  const renderImage=inProject(project=>page(manifest&&isImageCapability(manifest)?<ImageStudio
    sharedFeed={<TeamRuns {...studioAccess} project={project} version={version}
      titles={catalogueTitles(catalogue)} feed={feedScope(catalogue,"image",[manifest.id])}
      examples="image" outputAction={run=>run.output_ids[0]?<>
        <LinkButton variant="secondary" href={`#imageedit/${encodeURIComponent(run.output_ids[0])}`}>Edit image</LinkButton>
        {canCreate&&<Button variant="secondary" onClick={()=>void useImageInVideo(run.output_ids[0])}>Use in video</Button>}
        {canCreate&&studio?.kind==="marketing"&&<Button variant="secondary" onClick={()=>useImageInStoryboard(project,run.output_ids[0])}>Add to storyboard</Button>}
      </>:null} hero={()=> <ToolHero kind={studio?.kind==="remix"?"remix":"picture"}/>}/>}
    adStudio={studio?.kind==="marketing"} remixStudio={studio?.kind==="remix"}
    modelOptions={(studio?.choices??imageModelsForTab(shownImages,imageTab)).map(m=>({value:m.id,label:capabilityFunction(m),note:m.title.split(" (")[0]}))}
    onModel={(id,inputs)=>{
      const selected=(studio?.choices??catalogue).find(m=>m.id===id);
      if(!selected)return;
      const nextDraft=inputs?imageDraftWithReferences(selected,imageDraft,inputs)
        :studio?imageDraftForTab(selected,imageDraftMemory.current,imageDraft)
        :imageTabFor(manifest.id,route)==="create"&&imageTabFor(selected.id,route)==="create"?carryCreateDraft(selected,imageDraft)
        :defaultImageDraft(selected);
      setCapabilityId(id);
      imageDraftMemory.current[id]=nextDraft;
      setImageDraft(nextDraft);
      location.hash=studio?`${studio.kind}/${id}`:nativeWorkflowHash(selected);
    }}
    key={`${project.id}:${manifest.id}`} workspace={workspace} project={project} manifest={manifest}
    readiness={canCreate?(imageReadiness??{state:"offline",reasons:["Image readiness has not been checked."],missing:[]})
      :{state:"unsupported",reasons:[workspace.role==="viewer"?"Viewer access is read-only.":"Sign in to generate images."],missing:[]}}
    workerName={imageWorker?.name} install={onLine=><ToolInstallSlot call={call} workspace={workspace} tool={manifest} readiness={imageReadiness} workers={localWorkers} onDone={refresh} onLine={onLine}/>} setupStep={catalogueLoaded&&!imageWorkers.some(w=>w.enabled)?<ImageSetupStep readiness={imageReadiness} viewer={workspace.role==="viewer"} admin={workspace.role==="admin"} canQueue={canCreate} guest={hosted} onConnect={openWorkerSettings}/>:undefined} onUseInVideo={canCreate?assetId=>void useImageInVideo(assetId):undefined}
    onUseInStoryboard={canCreate&&studio?.kind==="marketing"?assetId=>useImageInStoryboard(project,assetId):undefined}
    batchContext={{userId:user.id,workerId:imageWorker?.id??"",call,onChanged:refresh,photosetAllowed:identityPhotosetWorkerAllowed(user.localSingleUser,imageWorker?.origin)}}
    assets={imageAssets} runs={imageRuns} sharedCreate={!studio&&imageTab==="create"}
    createModelIds={shownImages.filter(m=>imageTabFor(m.id,"image")==="create").map(m=>m.id)}
    draft={imageDraft} busy={imageBusy} onDraftChange={draft=>{imagePrompt.change(imageDraft,draft);setImageDraft(draft);imageDraftMemory.current[manifest.id]=draft;setImageIntentKey("");}}
    onGenerate={draft=>void generateImage(draft)} onPromptSent={imagePrompt.sent} onCancel={canCreate?cancelImageRun:undefined}
    canCancelRun={run=>workspace.role==="admin"||run.created_by===user.id} onRetake={canCreate&&!imageIntentKey&&!imageBusy?retakeImage:undefined}/>:null,manifest?"fill":undefined));
  const renderComposer=inProject(project=>page(composerManifest?<TeamComposer key={`${project.id}:${composerManifest.id}`} manifest={composerManifest}
      workflowIds={effects?[effects.id]:motion?.workflowIds} onCapability={chooseWorkflow} {...composerProps} project={project} workers={makeReal?localWorkers:runWorkers}
      finishPacks={makeReal||effects||motion?undefined:navigation.finishPacks}/>:null,composerManifest?"fill":undefined));
  const modeScreen=()=><ModeScreen {...studioAccess} offline={offline} screen={resolved} version={version} projects={projects} project={project} onProject={setProjectId}
      onNewProject={()=>setCreatingProject(true)} catalogue={catalogue} models={intentModels} workers={localWorkers} tools={intentAvailable} onTool={runIntent}/>;
  const screenRenderers={chat:modeScreen,canvas:modeScreen,
    openjutsu:inProject(project=>openJutsuScreen&&<section className="cf-team__content ds-page ds-page--fill">{renderOpenJutsu(project,openJutsuScreen.selection)}</section>),
    "chatgpt-unavailable":inProject(()=><ChatgptUnavailable onLocal={()=>setRunOn("local")}/>),
    chatgpt:inProject(project=>chatgpt&&<section className="cf-team__content">
        <ChatgptImageStudio key={`${workspace.id}:${project.id}:${routeHash}:${chatgpt.feature}`} feature={chatgpt.feature}
          {...screenAccess} incoming={incoming} project={project} user={user} version={version} onQueued={refresh}/>
      </section>),
    router:inProject(project=>routerScreen&&<section className="cf-team__content"><CloudRenderStudio key={`${workspace.id}:${project.id}:${route}:${videoMode}:${routerImageTab}:${linkedImage??""}:${changeChoiceFromHash(routeHash)}`}
      {...screenAccess} incoming={incoming} feature={routerScreen.feature} project={project} user={user} hosted={hosted} connection={navigation.connection} version={version} onQueued={refresh}
      onSettings={()=>hosted?setCloudSignIn(true):setSettings("account")} onLocal={()=>setRunOn("local")}
      onFeature={f=>{location.hash=`video/transform/${f==="replace-character"?"person":f==="motion-transfer"?"motion":f==="object-swap"?"swap":f==="video-upscale"?"upscale":f==="video-cutout"?"cutout":"restyle"}`;}}/></section>),
    "3d":inProject(project=>threeD&&<section className="cf-team__content cf-nodes-page">
        <ThreeDStudio tool={threeD.tool} navigation={workspaceMenu.threeD} status={<ProblemBar/>}>
      {threeD.tool==="image"?<ImageTo3DPanel ready={readyManifests} manifest={threeD.manifest} workflows={threeD.choices}
        initialAssetId={threeD.assetId} onCapability={id=>{location.hash="3d/image/"+id+(threeD.assetId?"/"+threeD.assetId:"");}}
        {...studioAccess} project={project} workers={targetWorkers(workers,navigation.runTargets.selected)} onQueued={refresh}/>
      :threeD.tool==="text"?<TextTo3DPanel {...studioAccess} key={project.id} catalogue={catalogue}
        project={project} workers={runWorkers} onQueued={refresh}/>
      :threeD.tool==="viewer"||threeD.tool==="mesh"||threeD.tool==="texture"?<ModelToolsPanel
        key={[project.id,threeD.tool,threeD.assetId].join(":")} mode={threeD.tool}
        initialAssetId={threeD.assetId} tools={workspaceMenu.threeD.tools.map(tool=>tool.id)}
        {...screenAccess} project={project} onChanged={refresh}/>:null}
        </ThreeDStudio>
      </section>),
    nodes:()=>nodes&&<section className="cf-team__content cf-nodes-page"><ComfyNodes screen={nodes}
        workspace={workspace} workers={targetWorkers(workers,nodes.target)} catalogue={catalogue.filter(m=>localReady.has(m.id))}
        canEdit={canCreate} serverOffline={offline} onChanged={refresh} onWorkerSettings={openWorkerSettings}/></section>,
    projects:()=><section className="cf-team__content"><Page narrow><TeamProjects
        projects={projects} projectId={projectId} loading={projectsLoading&&!waiting} canCreate={canCreate}
        onCreate={createProject} onOpen={id=>{setProjectId(id);location.hash="library";}}/></Page></section>,
    checking:renderRecovery,
    missing:renderRecovery,
    block:renderBlock,
    "film-studio":renderBlock,
    workflow:inProject(project=>explicitWorkflow&&page(<TeamComposer key={`${project.id}:${routeHash}`} manifest={explicitWorkflow}
      onCapability={choose} {...composerProps} project={project} workers={runWorkers}/>,"fill")),
    make:inProject(()=>page(<StartScreen tools={workspaceMenu.homeTools} onOpen={openStartTask} hosted={hosted} connection={navigation.connection} onComfyKey={()=>setCloudSignIn(true)}/>)),
    imageedit:renderEdit,
    fotofield:renderEdit,
    characters:inProject(project=>characters&&page(<CharacterWorkspace {...studioAccess} mode={characters.tab} project={project} catalogue={catalogue}
      onOpenStoryboard={boardId=>{setVideoMode("storyboard");location.hash=`video/storyboard/${encodeURIComponent(boardId)}`;}}
      onOpenCharacters={()=>openProjectTab("characters")}
      onOpenScenes={canCreate?()=>openProjectTab("scenes"):undefined}
      onOpenImages={characterEditor?record=>openCharacterImages(record,characterEditor,project.id):undefined}
        />,undefined,characters.tab==="characters"?"cast":"scenes")),
    audio:inProject(project=>audioRequirements&&page(<AudioStudio userId={user.id} key={`${workspace.id}:${project.id}`} workspace={workspace} project={project} call={call} requirements={audioRequirements} onChanged={refresh} setupStep={setupStep}/>)),
    // An old Edit Area address: with the H3 swap installed it opens Change › Object swap (navigation.ts).
    "edit-area":inProject(project=>editArea&&page(changeScreen(project,"edit",
      <EmptyState title="Video editing is not ready" text="Check the required local workflows in Models."
        action={<Button variant="secondary" onClick={openModels}>Open Models</Button>}/>),"fill")),
    trim:inProject(project=>trim&&videoEditRequirements&&page(<VideoEditStudio key={`${workspace.id}:${project.id}`} initialAssetId={trim.assetId}
      {...screenAccess} project={project} requirements={videoEditRequirements} onChanged={refresh}
      userId={user.id} extensionWorkerId={trimExtension?.workerId}
      maxGenerationFrames={trimExtension?.manifest.controls.find(control=>control.id==="generation_frames")?.max??13}/>,"fill")),
    transform:inProject(project=>transform&&page(<TransformVideo manifests={catalogue} statuses={statuses} user={user} workspace={workspace} project={project}
      workers={transform.choice==="reframe"?localWorkers:runWorkers} call={call} canQueue={canCreate} authorized={authorized}
      onCapability={setCapabilityId} onQueued={refresh} onModels={openModels} choice={transform.choice} reframe={transform.reframe} unifiedSwap={transform.unifiedSwap}
      replace={transform.person?top=>renderOpenJutsu(project,transform.person!,top):undefined}
      swapThing={swapPicksHere.thing||swapPicksHere.person||swapPicksHere.look?top=>changeScreen(project,"swap",<SwapPanel key={project.id} top={top} workspace={workspace} project={project} call={call}
        canEdit={canCreate} picks={swapPicksHere} onChanged={refresh}/>)
        :undefined}
        />,"fill")),
    image:renderImage,
    remix:renderImage,
    marketing:renderImage,
    keyframes:inProject(project=>keyframes&&page(<KeyframeStudio {...studioAccess} key={`${workspace.id}:${project.id}`} project={project}
      catalogue={catalogue} workers={runWorkers}
      localEnabled={keyframes.target==="local"} connection={navigation.connection} onComfyKey={()=>setCloudSignIn(true)} setupStep={setupStep} onModels={openModels} onChanged={refresh} incoming={routerIncoming?.workspaceId===workspace.id&&routerIncoming.projectId===project.id?routerIncoming:undefined}/>,"fill")),
    storyboard:inProject(project=>storyboard&&page(<TeamStoryboard key={`${project.id}:${storyboard.boardId??""}`}
      initialBoardId={storyboard.boardId} setupStep={setupStep} runTarget={storyboard.target} connection={navigation.connection}
      incomingPremise={storyboardIdea?.projectId===project.id&&storyboardIdea.workspaceId===workspace.id?storyboardIdea.text:undefined}
      incomingAssetId={storyboardImage?.projectId===project.id&&storyboardImage.workspaceId===workspace.id?storyboardImage.assetId:undefined}
      onPremiseConsumed={()=>setStoryboardIdea(null)} onIncomingConsumed={()=>setStoryboardImage(null)}
      {...studioAccess} project={project} catalogue={catalogue} workers={targetWorkers(workers,storyboard.target)}/>,"fill")),
    video:renderComposer,
    motion:renderComposer,
    effects:renderComposer,
    enhance:inProject(project=>resolved?.kind==="enhance"&&page(<EnhanceVideo key={project.id} screen={resolved} onCapability={chooseWorkflow} {...composerProps} project={project} workers={localWorkers}/>,"fill")),
    "make-real":renderComposer,
    library:inProject(project=>library&&page(<TeamLibrary {...studioAccess} screen={library} titles={catalogueTitles(catalogue)} key={project.id}
      project={project} version={version} videoEditReady={trimReady} onEditVideo={asset=>{location.hash=`video/trim/${asset.id}`;}}/>,undefined,"library")),
    catalogue:()=>null, // The Models dialog is owned by the shell.
    standalone:()=>null, // Standalone roots are mounted by main.tsx.
  } satisfies Record<ResolvedScreen["kind"],()=>ReactNode>;

  const runControls=<>{runOnControl}{workspaceControl}</>;const accountMenu=workspaceMenu.account;
  const signIn=()=>user.accounts?setAccountOpen(true):setCloudSignIn(true);
  const home=phone&&navigation.section==="make";
  const projectPicker=projects.length>0&&<ProjectPicker projects={projects} projectId={projectId} name={project?.name} phone={phone} library={navigation.section==="library"}
    onProject={setProjectId} onAdd={workspaceMenu.topBar.addProject?()=>setCreatingProject(true):undefined} onSetup={home&&!hosted?()=>setSetupOpen(true):undefined}/>;
  const setup=navigation.section==="make"&&!hosted&&<GettingStarted trigger={!phone} open={setupOpen} onOpenChange={setSetupOpen} admin={workspace.role==="admin"} audience={audienceOf(user)} workers={workers} onModels={openModels} onSettings={()=>setSettings("workers")}/>;
  const accountControl=<AccountControl user={user} account={account} menu={accountMenu} workspace={workspace} mode={workspaceMode} onMode={setWorkspaceMode} modeInMenu={!hosted} hosted={hosted} runOn={runControls}
    onSignIn={signIn} onModels={openModels} onGuide={()=>setGuide(true)} onSettings={()=>setSettings("account")}
    onComfyKey={()=>setCloudSignIn(true)} onSignOutComfy={()=>void signOutCloud()} onSignOut={onSignOut}/>;
  return <div className="cf-team" data-layout={navigation.layout}>
    {/* Outside the workspace bar: Canvas mode has none, and the first start must still offer the setup. */}
    <OnboardingGate open={onboardingOpen} workspaceId={workspace.id} call={call} onClose={()=>{setOnboardingOpen(false);refresh();}}/>
    {workspaceMenu.welcome&&<Welcome tools={workspaceMenu.tools} onOpen={openStartTask}/>}
    {accountOpen&&<AccountDialog onClose={()=>setAccountOpen(false)} onSignedIn={onAccount} onComfyKey={()=>setCloudSignIn(true)}/>}
    {guide&&<Guide
      hosted={hosted} cloudConnected={!!account?.connected} onClose={()=>setGuide(false)}
      onCloudSignIn={hosted?()=>{setGuide(false);setCloudSignIn(true);}:undefined}
    />}
    {cloudSignIn&&<CloudSignIn workspaceId={workspace.id} call={call} onClose={()=>setCloudSignIn(false)} onSignedIn={signedInCloud}/>}
    <ScrollFades/><Reveal/>
    <HoverPreview previews={NAV_PREVIEWS}><TopBar
      /* A visitor without an account menu keeps Run on in the phone's More sheet. */
      more={phone&&accountMenu.kind==="sign-in"?runControls:undefined}
      brand={<BrandLogo compact className="ds-topbar__brand-image"/>} brandHref={navigation.brandHref}
      /* The bottom bar holds five places: on a phone Audio is reached through the Video menu. */
      current={navigation.activePlace?PLACE[phone&&navigation.activePlace==="audio"?"video":navigation.activePlace].href:""}
      items={navigation.places.filter(id=>!phone||id!=="audio").map(id=>PLACE[id])}
      secondary={workspaceMenu.site}
      end={<>
        <UpdateAlert hosted={hosted}/>
        {phone&&workspaceBar&&projectPicker}
        {workspaceMenu.barHelp&&<IconButton label="How it works" onClick={()=>setGuide(true)}><CircleHelp size={phone?18:16}/></IconButton>}
        {jobs}
        {accountControl}
      </>}
    /></HoverPreview>
    <ConnectionContext.Provider value={navigation.connection}><WorkflowInfoProvider><MediaEditProvider canAnnotate={!!editRoute} onEdit={canCreate?editPreview:undefined} saveCrop={canCreate?savePreviewCrop:undefined} tools={mediaTools}><RecreateProvider value={recreate}><RescueProvider value={rescue}><RecreateMediaProvider value={recreateMedia}><AmbientReelProvider src={reelForSection(section)}>
    <div className="cf-team__body">
    <div className="cf-team__main ds-canvas">
    {home&&setup}{home&&<ProblemBar/>}
    {workspaceBar&&!home&&<WorkspaceBar density={route!=="imageedit"}
      tabs={videoTabs?{
        label:"Video workspace",value:videoTabs.active,items:videoTabs.items,onChange:id=>{
          const tab=videoTabs.items.find(item=>item.id===id);
          if(tab?.mode)setVideoMode(tab.mode);
          if(tab?.href)location.hash=tab.href;
        },
      }
        :projectTabs?{
          label:projectTabs.label,value:projectTabs.active,items:projectTabs.items,onChange:openProjectTab,
        }
        :imageTabs?{label:"Image workspace",value:imageTabs.active,items:imageTabs.items,onChange:id=>{
          const tab=imageTabs.items.find(item=>item.id===id);
          if(!tab?.action)return;
          const {action}=tab;
          if(action.kind==="provider")setRouterImageTab(tab.id);
          else{
            setImageDraft(imageDraftForTab(action.manifest,imageDraftMemory.current,imageDraft));
            setCapabilityId(action.manifest.id);
          }
          location.hash=action.href;
        }}
        :undefined}
      end={<><ProblemBar/>{!phone&&projectPicker}{setup}</>}
      info={<WorkflowInfoButton/>}
      />}
    {cloudDialog&&<CloudRunDialog kind={cloudDialog} onUse={useCloud} onKeep={keepRunTarget}
      onClose={()=>setCloudDialog(null)} keepLabel={hosted?"Keep current target":undefined}/>}
    {!workspaceBar&&resolved.kind!=="3d"&&<ProblemBar/>}
    <AppProblems call={call} offline={offline} authorized={authorized} failure={error} onBack={back} onReconnect={onReconnect}
      check={keptCheck([audioCheck,videoCheck])}/>
    <KeptScreens activeKey={keptScreenKey(resolved.kind,workspace.id,projectId)} render={()=>screenRenderers[resolved.kind]()}/>
    </div>
    </div>
    </AmbientReelProvider></RecreateMediaProvider></RescueProvider></RecreateProvider></MediaEditProvider></WorkflowInfoProvider></ConnectionContext.Provider>
    <Dialog wide className="cf-models-dialog" open={modelsOverlay.open&&authorized} title="Models" onClose={closeModels}>
      <CapabilityCatalogue embedded plain={navigation.plainCatalogue} install={{call,workspace,workers:localWorkers,onDone:refresh}} manifests={navigation.catalogueManifests} statuses={statuses} checking={checking}
        loadFailed={offline?"CreativeField is not answering.":!catalogueLoaded&&error?.load?error.raw:undefined} onReload={refresh}
        recheckLabel={workspace.role==="admin"?"Probe workers and recheck":"Refresh status"}
        onRecheck={()=>void recheck()} onChoose={id=>{setModelsRequested(false);choose(id);}}
        setup={bare?<SetupEmpty {...me} onConnect={()=>{closeModels();openWorkerSettings();}} then="Then workflows appear here."/>:undefined}
        library={controls=><ComfyLibraryPanel workspace={workspace} workers={workers} call={call} controls={controls} onWorkerSettings={()=>{closeModels();openWorkerSettings();}}/>}
        onLibrary={()=>{const enhancer=readyManifests.find(m=>m.category==="enhance");if(!enhancer)return;setModelsRequested(false);setVideoMode("create");setCapabilityId(enhancer.id);location.hash="video";}}/>
    </Dialog>
    <ProjectCreateDialog open={creatingProject&&canCreate} onClose={()=>setCreatingProject(false)} onCreate={createProject}/>
    <TeamSettings
      initialSection={authorized?settings:null} navigation={workspaceMenu.settings} onClose={closeSettings}
      workspace={workspace} user={user} workers={workers} call={call} developer={{on:developerMode,onChange:setDeveloperMode}} onChanged={refresh} onSignOut={onSignOut}
    />
  </div>;
}



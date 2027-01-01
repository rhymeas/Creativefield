import {Clapperboard,GalleryHorizontalEnd,Gauge,History,ImagePlus,Images,LayoutGrid,Lightbulb,Mountain,Pencil,Replace,Rotate3d,Scissors,Sparkles,SquareDashedMousePointer,Users,Video,Wand2,Workflow,type LucideIcon} from "lucide-react";
import {filmTools,type FilmTools} from "../capabilities/film-tools";
import {createsImages,isSelectedImageModel} from "../capabilities/image-model-selection";
import {cloudFeature,routerModelsFor,type CloudFeature} from "../capabilities/router-models";
import {capabilitySurface,isCreateVideoWorkflow,isImageWorkflow,isVideoWorkflow} from "../capabilities/surfaces";
import {FLASH_EFFECT_CLIPS_ID,isEffectClips,isFlashVideoCreate,isSupersededLocalVideoWorkflow,defaultModel,routeTask,taskPacks,type ModelPrefs,type TaskId} from "../capabilities/tasks";
import type {CapabilityManifestV2} from "../capabilities/types";
import {finishRoleOf,roleCandidates} from "../capabilities/roles";
import {VIDEO_REFRAME_ID} from "../capabilities/video-reframe";
import {isMaskedEdit} from "./masked-state";
import {resolveOpenJutsu} from "./openjutsu-navigation";
import {LANDING_HASH,rootViewFromHash,routeState,sectionFromHash,type RouteState} from "./route-state";
import {changeChoiceFromHash,startTasks,type StartTaskId} from "./start-tasks";
import {modelName} from "../capabilities/model-names";
import {transformCandidates} from "./transform-video-state";
import {unrunnableTools} from "./unrunnable-tools";
import type {Worker} from "./api";
import {tasksWithoutConnection} from "./start-without-connection";
import {imageTo3DWorkflows,NATIVE_THREE_D_TOOLS,threeDTool,type ThreeDTool} from "./three-d/tools";
import {videoModeFromHash} from "./video-edit/state";
import {isMotionTransfer,type ChangeChoice} from "./transform-video-state";
import {nativeWorkflowHash,videoWorkflowMode,type VideoWorkspaceMode} from "./workflow-navigation";

export type RunTarget="local"|"cloud"|"router"|"chatgpt";
export type ImageTab="create"|"angles"|"relight"|"edit"|"upscale"|"cutout";
export type ImageEditEntry="annotate"|"modify"|"relight";
type Readiness="checking"|"ready"|"unavailable";
/** The website has no graphics card: what the visitor can still connect before a main action works.
 *  "checking": the Comfy account has not answered yet, so neither the choice nor the main action shows.
 *  "pc-or-comfy": nothing is connected. "pc": only the app can do it (cloud films do not start yet,). */
export type Connection="checking"|"pc-or-comfy"|"pc";
type RouterAvailability=(feature:CloudFeature)=>boolean;
export type VideoMenuId="openjutsu"|"create"|"trim"|"edit"|"talk"|"storyboard"|"transform"|"motion"|"enhance";

const videoEntry=(id:VideoMenuId,title:string,text:string,href:string)=>({id,title,text,href});

type VideoTabId=Exclude<VideoWorkspaceMode,"replace">|"openjutsu"|"makereal";
type VideoTab={id:VideoTabId;label:string;icon:LucideIcon;href?:string;mode?:VideoWorkspaceMode};
const VIDEO_TAB_LABELS:Record<VideoTabId,string>={
  workflow:"Workflow",storyboard:"Storyboard",keyframes:"Keyframes",create:"Create Video",
  edit:"Edit Area",transform:"Change",openjutsu:"OpenJutsu",makereal:"Make it real",effects:"Effects",trim:"Trim",enhance:"Enhance",
};
/* Every sub-navigation entry carries its icon here, beside its label; screens never map ids to icons. */
const VIDEO_TAB_ICONS:Record<VideoTabId,LucideIcon>={
  workflow:Workflow,storyboard:Clapperboard,keyframes:GalleryHorizontalEnd,create:Video,
  edit:SquareDashedMousePointer,transform:Replace,openjutsu:Users,makereal:Wand2,effects:Sparkles,trim:Scissors,enhance:Gauge,
};
const videoTab=(id:VideoTabId,href?:string,mode?:VideoWorkspaceMode):VideoTab=>({id,label:VIDEO_TAB_LABELS[id],icon:VIDEO_TAB_ICONS[id],href,mode});
const videoModeTab=(mode:Exclude<VideoWorkspaceMode,"replace"|"workflow">)=>videoTab(mode,mode==="create"?"#video":`#video/${mode}`,mode);

const libraryTabs=[
  {id:"assets",label:"Assets",icon:Images,href:"#library/assets"},
  {id:"runs",label:"Runs",icon:History,href:"#library/runs"},
];
const characterTabs=[
  {id:"characters",label:"Cast",icon:Users,href:"#characters"},
  {id:"scenes",label:"Scenes",icon:Mountain,href:"#characters/scenes"},
];

type ImageMenuAction=
  | {kind:"open";href:string}
  | {kind:"create";workflowId:string}
  | {kind:"router";tab:"angles"|"relight"|"upscale"|"cutout"}
  | {kind:"workflow";workflowId:string};
type ImageMenuEntry={id:string;title:string;text:string;action:ImageMenuAction};
export type AccountAction="profile"|"history"|"models"|"nodes"|"guide"|"source"|"settings"|"connect-comfy"|"sign-out-comfy"|"sign-out"|"quit";
export type AccountNavigation=
  | {kind:"sign-in"}
  | {kind:"menu";items:AccountAction[];showKeyPrivacy:boolean};
export type SettingsTabId="account"|"phone"|"aitext"|"chatgpt"|"providers"|"members"|"workers"|"about";
type SettingsTab={id:SettingsTabId;label:string};
/** The switches of the first Settings tab, in order; "report" is the support report's link. */
export type SettingsSwitch="performance"|"fast-next"|"help-improve"|"developer"|"report";
export type SettingsNavigation={tabs:SettingsTab[];switches:SettingsSwitch[];canSignOut:boolean;workerSetup:boolean;
  /** How it works, the source code and the version stand on the Settings screen wherever the menu has one; a menu without it keeps its two help rows. */about:boolean;
  /** Use on my phone: offered to the admin of this computer's studio, sitting at the computer. */phoneDoor:boolean;
  /** Developer Mode on this computer: the engine's Update and Go back buttons in the Workers tab. */engineControls:boolean;
  /** Developer Mode on this computer: the live app and engine logs in the Workers tab. */logs:boolean;
  /** Developer Mode on this computer: the Stable / Beta update choice in the Workers tab; drawn only where the
   *  desktop shell can update itself (platform.update.channel()). */updateChannel:boolean;
  /** Developer Mode on this computer: the model of each layer split block and its comparison. */layerModels:boolean};
const accountTab={id:"account",label:"General"} as const;
const workersTab={id:"workers",label:"Workers"} as const;
const routerImageTools=[
  ["angles","camera angles","Turn the subject to a new angle"],
  ["relight","relight","Change the light and the mood"],
  ["upscale","sharper and bigger","Upscale a picture"],
  ["cutout","cut out","Remove the background"],
] as const;

export type NavigationInput={
  hash:string;
  audience:"local"|"guest"|"signed-in-guest";
  hasProject:boolean;
  canCreate:boolean;
  hasWorkers?:boolean;
  workspaceCount?:number;
  workspaceAdmin?:boolean;
  localSingleUser?:boolean;
  /** A phone that only looks at the computer from afar: no Quit there, it would close the app on the computer. */
  remoteDevice?:boolean;
  /** Hosted: the visitor has a real account, so the menu has Sign out and Comfy is a later step. */
  hostedAccount?:boolean;
  access?:"ready"|"offline"|"reconnect";
  runTarget:RunTarget;
  cloud:{worker:boolean;connected?:boolean;canSubmit?:boolean;consent?:boolean;/** Website: the account has not answered yet. */pending?:boolean};
  catalogue:CapabilityManifestV2[]|null;
  ready:ReadonlySet<string>;
  localReady?:ReadonlySet<string>;
  /** The model picked per task on this device (model-choice.ts); `defaultModel` reads it. */
  choices?:ModelPrefs["choices"];
  /** This computer's ComfyUIs: a tool they cannot run and the app cannot complete is left out (unrunnable-tools.ts). */
  localWorkers?:readonly Worker[];
  routerFeatures?:ReadonlySet<CloudFeature>;
  /** editArea: the Wan mask+edit fallback is ready. changeSwap: the H3 object swap is ready, so Edit Area folds into Change › Object swap. */
  requirements:{trim:Readiness;audio:Readiness;editArea:boolean;changeSwap?:boolean};
  selection?:{videoMode?:VideoWorkspaceMode;workflowId?:string;imageTab?:ImageTab};
  models?:{open:boolean;returnHash?:string};
  openJutsuExperiment?:string;
  filmStudioInstalled?:boolean;
  /** The person's workspace mode (,): Simple opens the chat and Canvas the boards where Studio opens All tools. Read only here. */
  workspaceMode?:"studio"|"simple"|"canvas";
  /** Developer Mode (, architecture skill rule 2): on this computer the node graph, workers and provider keys
   *  show only when it is on. Hosted is unchanged. Read only here. */
  developerMode?:boolean;
  /** The desktop app: the logo leads to All tools, never to the website. */
  desktopApp?:boolean;
};

/** A second ComfyUI on this computer is saved as "This computer, port 8309". Outside Developer Mode it is "This computer 2". */
export function shownWorkers<T extends {name:string}>(workers:T[],developerMode:boolean):T[]{
  if(developerMode)return workers;
  const taken=new Map<string,number>();
  return workers.map(worker=>{
    const name=worker.name.replace(/, port \d+$/,""),seen=taken.get(name)??0;
    taken.set(name,seen+1);
    return name===worker.name&&!seen?worker:{...worker,name:seen?`${name} ${seen+1}`:name};
  });
}

type RunChoice={target:RunTarget;action:"select"|"sign-in"|"setup"|"consent"|"plan-required"};
const runTargetLabels:Record<RunTarget,string>={local:"This computer",cloud:"Comfy Cloud",router:"Comfy Router",chatgpt:"ChatGPT"};
/** The places of the top bar (the bottom bar on a phone), in order. */
export type PlaceId="home"|"image"|"video"|"3d"|"audio"|"fotofield"|"filmstudio"|"canvas"|"library";
/* The phone bar holds five: there these are reached through the Image or Video menu, which then lights up. */
const PHONE_HOME:Partial<Record<PlaceId,"image"|"video">>={"3d":"image",audio:"video",fotofield:"image",filmstudio:"video"};
export const phonePlaces=(places:readonly PlaceId[])=>places.filter(id=>!PHONE_HOME[id]);
export const phonePlace=(id:PlaceId)=>PHONE_HOME[id]??id;
type NamedScreen="make"|"projects"|"catalogue"|"audio";
export type LibraryScreen={kind:"library";tab:"assets"}|{kind:"library";tab:"runs";linkedRunId?:string};
type NodeEntry={kind:"feature"|"run";id:string};
export type NodesScreen={kind:"nodes";target:"local";entry?:NodeEntry}|{kind:"nodes";target:"cloud"};
export type BlockDelivery={kind:"router"}|{kind:"previs"|"depth";manifest:CapabilityManifestV2};
export type BlockScreen={kind:"block";delivery?:BlockDelivery}|{kind:"film-studio";delivery?:BlockDelivery;/** What the studio films with, for its install offer. */filmTools:FilmTools};
type OpenJutsuSelection=ReturnType<typeof resolveOpenJutsu>["screen"];
export type ResolvedScreen=
  | Exclude<RouteState,{kind:"screen"}>
  | {kind:NamedScreen}
  /** #ds, #nodedesign and #home: main.tsx mounts these instead of the studio. */
  | {kind:"standalone";root:"showcase"|"node-design"|"home"}
  | {kind:"chatgpt";feature:"image-edit"|"image-angles"|"image-relight";assetId?:string}
  | {kind:"chatgpt-unavailable"}
  | {kind:"fotofield"|"imageedit";assetId?:string;entry?:ImageEditEntry}
  | {kind:"image";tab:ImageTab;workflowId?:string}
  | {kind:"characters";tab:"characters"|"scenes";imageEditor?:CapabilityManifestV2}
  | {kind:"remix"|"marketing";manifest:CapabilityManifestV2;choices:CapabilityManifestV2[]}
  | {kind:"motion";manifest:CapabilityManifestV2;workflowIds:string[]}
  | BlockScreen
  | LibraryScreen
  | NodesScreen
  | {kind:"video";mode:VideoWorkspaceMode;workflowId?:string;change?:ReturnType<typeof changeChoiceFromHash>}
  | {kind:"storyboard";boardId?:string;target:"local"|"cloud"|"router"}
  | {kind:"keyframes";target:"local"|"router"}
  | {kind:"edit-area";assetId?:string;ready:boolean}
  | {kind:"transform";choice:ChangeChoice;reframe?:CapabilityManifestV2;/** Swap a thing also covers a person and the whole look here (DOC-2191). */unifiedSwap?:boolean;/** Replace character inside Change: the OpenJutsu composer, routed by manifest role. */person?:Extract<OpenJutsuSelection,{kind:"composer"}>}
  | {kind:"make-real";manifest:CapabilityManifestV2}
  | {kind:"effects";manifest:CapabilityManifestV2}
  | {kind:"trim";assetId?:string}
  | {kind:"enhance";packs:CapabilityManifestV2[];assetId?:string}
  | {kind:"workflow";manifest:CapabilityManifestV2}
  | {kind:"router";feature:CloudFeature;assetId?:string}
  | {kind:"3d";tool:"image";manifest:CapabilityManifestV2;choices:CapabilityManifestV2[];assetId?:string}
  | {kind:"3d";tool:Exclude<ThreeDTool,"image">|"overview";assetId?:string}
  | {kind:"openjutsu";selection:OpenJutsuSelection}
  /** Simple mode: the chats of the projects, one open (#chat, #chat/<thread>). */
  | {kind:"chat";threadId?:string}
  /** Canvas mode: the project's boards, or one open as an infinite Workbench canvas (#canvas, #canvas/<board>). */
  | {kind:"canvas";boardId?:string};

const imported=(manifest:CapabilityManifestV2)=>manifest.id.startsWith("imported-");
const selectableImage=(manifest:CapabilityManifestV2)=>isImageWorkflow(manifest)&&(isSelectedImageModel(manifest.id)||createsImages(manifest)||imported(manifest));
export const remixImageModel=(manifest:CapabilityManifestV2)=>["fibo2-edit","qwen-image-21-edit"].includes(manifest.id)&&selectableImage(manifest);
export const adImageModel=(manifest:CapabilityManifestV2)=>remixImageModel(manifest)||manifest.id==="flux2-klein-edit"&&selectableImage(manifest);
const selectableVideo=(manifest:CapabilityManifestV2)=>capabilitySurface(manifest)==="video-enhance"||
  isCreateVideoWorkflow(manifest)&&(isFlashVideoCreate(manifest.id)||imported(manifest));
const supportsCloud=(manifest:CapabilityManifestV2)=>manifest.routes.some(route=>route.execution==="comfy_cloud"&&route.implementation==="implemented");
const catalogueReady=(input:NavigationInput)=>input.catalogue!==null;
const missing=(title:string,text:string,href="#make",label="All tools"):ResolvedScreen=>({kind:"missing",title,text,next:{href,label}});

export function imageTabFor(manifestId:string|undefined,route:string):ImageTab{
  if(route==="imageedit")return "edit";
  if(!manifestId)return "create";
  if(taskPacks("image.relight").includes(manifestId))return "relight";
  return taskPacks("image.angles").includes(manifestId)?"angles":"create";
}

export function imageTabTarget<T extends {id:string}>(tab:ImageTab,models:T[],prefs?:ModelPrefs):T|undefined{
  if(tab==="edit")return undefined;
  return defaultModel(tab==="angles"?"image.angles":tab==="relight"?"image.relight":"image.create",models,prefs);
}

const IMAGE_TAB_LABELS:Record<ImageTab,string>={create:"Create",angles:"Angles",relight:"Relight",edit:"Edit",upscale:"Upscale",cutout:"Cut out"};
const IMAGE_TAB_ICONS:Record<ImageTab,LucideIcon>={create:ImagePlus,angles:Rotate3d,relight:Lightbulb,edit:Pencil,upscale:Gauge,cutout:Scissors};
const NATIVE_IMAGE_TABS=["create","angles","relight"] as const;

function nativeImageTabs<T extends {id:string}>(models:T[],prefs?:ModelPrefs){
  return NATIVE_IMAGE_TABS.flatMap(id=>{
    const manifest=imageTabTarget(id,models,prefs);
    return manifest?[{id,label:IMAGE_TAB_LABELS[id],manifest}]:[];
  });
}

export function imageTabs(models:Array<{id:string}>):Array<{id:ImageTab;label:string}>{
  return nativeImageTabs(models).map(({id,label})=>({id,label}));
}

type ImageTabAction={kind:"provider";href:string}|{kind:"workflow";manifest:CapabilityManifestV2;href:string};
type ImageWorkspaceTab={id:ImageTab;label:string;icon:LucideIcon;action?:ImageTabAction};

function resolveImageWorkspaceTabs(target:RunTarget,tab:ImageTab,models:CapabilityManifestV2[],router:RouterAvailability,prefs?:ModelPrefs){
  const remoteTabs:ImageTab[]|undefined=target==="chatgpt"?["angles","relight"]:target==="router"?
    [...NATIVE_IMAGE_TABS,...(router("image-upscale")?["upscale" as const]:[]),...(router("image-cutout")?["cutout" as const]:[])]:undefined;
  const items:ImageWorkspaceTab[]=remoteTabs
    ?remoteTabs.map(id=>({id,label:IMAGE_TAB_LABELS[id],icon:IMAGE_TAB_ICONS[id],action:{kind:"provider",href:"#image"}}))
    :nativeImageTabs(models,prefs).map(({id,label,manifest})=>({id,label,icon:IMAGE_TAB_ICONS[id],
      action:id===tab?undefined:{kind:"workflow",manifest,href:nativeWorkflowHash(manifest)},
    }));
  const active=items.some(item=>item.id===tab)||tab==="edit"?tab:items[0]?.id;
  return {active,items};
}

function selectReadyWorkflow(choices:CapabilityManifestV2[],ready:ReadonlySet<string>,current?:string,named?:string):CapabilityManifestV2|undefined{
  const requested=choices.find(model=>model.id===named);
  const previous=choices.find(model=>model.id===current);
  const available=choices.find(model=>ready.has(model.id));
  return requested??(previous&&(!available||ready.has(previous.id))?previous:available??choices[0]);
}

function resolveTarget(input:NavigationInput,section:string,openJutsu?:ReturnType<typeof resolveOpenJutsu>){
  const hosted=input.audience!=="local",signedIn=input.audience==="signed-in-guest";
  const cloudEligible=signedIn&&input.cloud.worker&&input.cloud.canSubmit!==false;
  const cloudAction:RunChoice["action"]=!input.cloud.worker?"setup":input.cloud.consent?"select":"consent";
  let selected:RunTarget=input.runTarget;
  if(hosted&&(selected!=="router"&&(!cloudEligible||selected!=="cloud")))selected=cloudEligible?"cloud":"router";
  if(!hosted&&selected==="cloud"&&!input.cloud.worker)selected="local";
  const choices:RunChoice[]=[];
  if(openJutsu){
    selected=openJutsu.screen.kind==="router"?"router":"local";
    if(input.canCreate&&!hosted){
      if(openJutsu.localAvailable)choices.push({target:"local",action:"select"});
      choices.push({target:"router",action:"select"});
    }
  }else if(input.canCreate&&hosted){
    choices.push({target:"router",action:signedIn?"select":"sign-in"});
    choices.push({target:"cloud",action:!signedIn?"sign-in":input.cloud.canSubmit===false?"plan-required":cloudAction});
  }else if(input.canCreate){
    choices.push({target:"local",action:"select"});
    choices.push({target:"cloud",action:cloudAction});
    choices.push({target:"router",action:"select"});
    if(section==="image"||section==="imageedit"||selected==="chatgpt")choices.push({target:"chatgpt",action:"select"});
  }
  return {selected,choices};
}

function runTargetOption(value:RunTarget,input:NavigationInput){
  const label=runTargetLabels[value];
  if(value==="local")return {value,label};
  if(value==="chatgpt")return {value,label,note:"Your sign-in · subscription quota"};
  if(input.audience==="guest")return {value,label,note:"Sign in with your own Comfy key"};
  if(value==="router")return input.audience==="local"
    ?{value,label:"Comfy Router · your own key",note:"Hosted models · your Comfy credits"}
    :{value,label,note:"Ready · FLUX, Seedance and Kling on your Comfy credits"};
  if(input.audience==="signed-in-guest"&&input.cloud.canSubmit===false)return {value,label,note:"Needs a paid Comfy plan"};
  const connected=input.audience==="signed-in-guest"||input.cloud.worker;
  return {value,label,note:connected?"Connected · uses your Comfy Cloud credits":"Set up a cloud worker · no render starts"};
}

function modelAvailability(input:NavigationInput){
  const catalogue=input.catalogue??[];
  const unrunnable=input.audience==="local"?unrunnableTools(catalogue,input.localWorkers??[],input.developerMode===true):new Set<string>();
  const offered=catalogue.filter(manifest=>!unrunnable.has(manifest.id));
  const implemented=offered.filter(manifest=>manifest.coverage.local==="implemented");
  /* Which parts of Change are gone as a whole: each had a workflow and none of them can run or be completed here. */
  const all=catalogue.filter(manifest=>manifest.coverage.local==="implemented");
  const none=(list:CapabilityManifestV2[])=>list.length>0&&list.every(manifest=>unrunnable.has(manifest.id));
  const gone={person:none(roleCandidates("change","replace-person",all)),
    swap:none(all.filter(manifest=>isMaskedEdit(manifest)||taskPacks("video.swap-thing").includes(manifest.id))),
    restyle:none(transformCandidates(all).restyle)};
  const ready=catalogue.filter(manifest=>input.ready.has(manifest.id));
  const image=implemented.filter(selectableImage);
  const localReady=input.localReady??input.ready;
  const previs=input.audience==="local"?routeTask("video.previs",catalogue.filter(manifest=>localReady.has(manifest.id)))?.pack:undefined;
  const defaultEffects=implemented.find(manifest=>isEffectClips(manifest.id)&&!isSupersededLocalVideoWorkflow(manifest.id));
  const imageStudios={remix:implemented.filter(remixImageModel),marketing:implemented.filter(adImageModel)};
  const motionChoices=implemented.filter(isMotionTransfer);
  return {catalogue,offered,unrunnable,gone,implemented,ready,image,previs,defaultEffects,imageStudios,motionChoices,threeDImages:imageTo3DWorkflows(catalogue),
    effects:!!defaultEffects&&input.ready.has(defaultEffects.id)};
}
type Models=ReturnType<typeof modelAvailability>;

/** Swap a thing is one tool on this computer (DOC-2191): it routes a person, a thing or the whole look by itself, so
 *  Replace character and New look are no separate doors there. Guests keep the Router tools. */
const oneSwapTool=(hosted:boolean,models:Models)=>!hosted&&!!routeTask("video.swap-thing",models.implemented);
/** The models each tool can run with, by the names the model menus show: Home "Find a tool" searches them too. */
function toolModels(id:StartTaskId,models:Models,unifiedSwap:boolean):string[]{
  const {implemented}=models;
  const of=(task:TaskId)=>{const ids=taskPacks(task,implemented);return implemented.filter(manifest=>ids.includes(manifest.id));};
  const video=()=>implemented.filter(manifest=>isCreateVideoWorkflow(manifest)&&selectableVideo(manifest));
  const person=()=>roleCandidates("change","replace-person",implemented),look=()=>transformCandidates(implemented).restyle;
  const lists:Partial<Record<StartTaskId,()=>readonly CapabilityManifestV2[]>>={
    picture:()=>models.image.filter(manifest=>imageTabFor(manifest.id,"image")==="create"),
    "fix-picture":()=>of("image.modify"),
    angles:()=>of("image.angles"),
    ad:()=>models.imageStudios.marketing,
    video,film:video,filmstudio:video,
    keyframes:()=>of("video.first-last"),
    "effect-clips":()=>models.defaultEffects?[models.defaultEffects]:[],
    talk:()=>implemented.filter(manifest=>manifest.category==="audio"),
    "swap-person":person,
    "swap-thing":()=>[...of("video.swap-thing"),...implemented.filter(isMaskedEdit),...(unifiedSwap?[...person(),...look()]:[])],
    "new-look":look,
    "copy-moves":()=>models.motionChoices,
    block:()=>implemented.filter(manifest=>capabilitySurface(manifest)==="video-effect"),
    sharpen:()=>implemented.filter(manifest=>!!finishRoleOf(manifest)),
    model3d:()=>models.threeDImages,
  };
  return [...new Set((lists[id]?.()??[]).map(manifest=>modelName(manifest.title)))];
}
/** The website runs its tools on the Comfy Router: the same search by model name, for the contracts each tool offers. */
const ROUTER_TOOL_FEATURES:Partial<Record<StartTaskId,readonly CloudFeature[]>>={
  picture:["image-create"],"fix-picture":["image-edit"],angles:["image-angles"],
  video:["video-create"],film:["video-create"],keyframes:["keyframes"],"effect-clips":["effects"],talk:["talk"],
  "swap-person":["replace-character","openjutsu"],"swap-thing":["object-swap"],"new-look":["restyle"],block:["restyle"],
  "copy-moves":["motion-transfer"],sharpen:["video-upscale"],model3d:["image-to-3d"],
};
const routerToolModels=(id:StartTaskId,router:RouterAvailability):string[]=>
  [...new Set((ROUTER_TOOL_FEATURES[id]??[]).filter(router).flatMap(routerModelsFor).map(model=>modelName(model.title)))];
function resolveImageMenu(hosted:boolean,models:Models,router:RouterAvailability,prefs:ModelPrefs):ImageMenuEntry[]{
  const entries:ImageMenuEntry[]=[];
  const create=imageTabTarget("create",models.image,prefs);
  const createAction:ImageMenuAction|undefined=hosted?{kind:"open",href:"#image"}:create&&{kind:"create",workflowId:create.id};
  if(createAction)entries.push({id:"create-image",title:"Create Image",
    text:hosted?"Make a picture with FLUX 2 Pro on your Comfy credits":"Generate a durable image with local ComfyUI",
    action:createAction});
  entries.push({id:"fotofield",title:"FotoField",text:"Our free photo editor: layers, masks and AI edits",
    action:{kind:"open",href:hosted?"#imageedit/layers":"#imageedit"}});
  if(hosted){
    for(const [tab,title,text] of routerImageTools){
      const feature=`image-${tab}` as const;
      const model=router(feature)?routerModelsFor(feature)[0]:undefined;
      if(model)entries.push({id:`router-${tab}`,title:`${model.title} ${title}`,text,action:{kind:"router",tab}});
    }
    return entries;
  }
  const installed=(task:"image.angles"|"image.relight")=>defaultModel(task,models.image,prefs)?.id;
  const angles=installed("image.angles"),relight=installed("image.relight");
  for(const {id} of models.image){
    if(id!==angles&&id!==relight)continue;
    entries.push({id,title:id===angles?"Camera angles":"Relight",
      text:id===angles?"Explore another view of your image":"Change light and atmosphere",action:{kind:"workflow",workflowId:id}});
  }
  return entries;
}

function resolveMenu(input:NavigationInput,models:Models,router:RouterAvailability){
  const hosted=input.audience!=="local",signedIn=input.audience==="signed-in-guest";
  const cloudJobs=signedIn&&input.cloud.canSubmit===true;
  const developer=hosted||input.developerMode===true;
  const sections=["video","image","3d",...(!hosted?["audio"]:[]),"make",...(!hosted||cloudJobs?["catalogue",...(developer?["nodes"]:[])]:[]),"library","projects"];
  const footer=!hosted?"catalogue":signedIn&&input.cloud.worker?"import":null;
  const videoWorkflows=models.ready.filter(manifest=>isVideoWorkflow(manifest)&&
    (!hosted||cloudJobs&&input.cloud.worker&&supportsCloud(manifest))&&!/^vace-.*restyle/.test(manifest.id)&&
    (capabilitySurface(manifest)!=="video-create"||isFlashVideoCreate(manifest.id)||imported(manifest)));
  const enhance=videoWorkflows.find(manifest=>manifest.category==="enhance");
  /* One Enhance entry stands for every finishing pack; those packs leave the menu list (their links still open). */
  const finishing=!hosted&&models.ready.some(manifest=>!!finishRoleOf(manifest));
  /* With Comfy Router picked in Run on, OpenJutsu still runs there. */
  const openJutsuGone=models.gone.person&&input.runTarget!=="router";
  const video=[
    ...(!openJutsuGone&&(!hosted||router("openjutsu"))?[videoEntry("openjutsu","OpenJutsu","Recast the characters of a clip from reference pictures","#openjutsu")]:[]),
    videoEntry("create","Create Video","Generate video from text or images","#video/create"),
    ...(input.requirements.trim==="ready"?[videoEntry("trim","Edit video","Cut a clip to the exact frame","#video/trim")]:[]),
    ...(hosted&&router("talk")?[videoEntry("talk","Make it talk","Lip sync a video to a voice","#audio")]:[]),
    ...(!hosted||router("video-create")?[videoEntry("storyboard","Storyboard","Plan shots and assemble them into one video","#video/storyboard")]:[]),
    videoEntry("transform","Change a video",models.gone.swap&&models.gone.person?"Transfer motion from one video to another":"Swap a thing or a person, transfer motion or restyle a video","#video/transform"),
    ...(finishing?[videoEntry("enhance","Enhance video","Sharper, bigger or smoother, in one run","#video/enhance")]
      :enhance?[videoEntry("enhance","Video Upscale","Enhance video quality",nativeWorkflowHash(enhance))]:[]),
  ];
  const image=resolveImageMenu(hosted,models,router,input);
  const hostedImageTo3D=router("image-to-3d")||cloudJobs&&input.cloud.worker&&models.threeDImages.some(supportsCloud);
  const threeDTools=NATIVE_THREE_D_TOOLS.filter(tool=>!hosted||tool.id==="viewer"||tool.id==="image"&&hostedImageTo3D)
    .map(tool=>({...tool,href:`#3d/${tool.id}`}));
  const threeDWorkflows=hosted||!input.canCreate?[]:models.implemented.filter(manifest=>manifest.category==="3d"&&imported(manifest));
  const threeD={canOpenMenu:input.canCreate,tools:threeDTools,
    workflows:threeDWorkflows.map(manifest=>({manifest,href:`#workflow/${manifest.id}`})),
    tabs:[{id:"overview",label:"Overview",icon:LayoutGrid,href:"#3d"},...threeDTools.map(({id,title,icon,href})=>({id,label:id==="workflows"?"Workflows":title,icon,href}))]};
  const hasSurface=(surface:ReturnType<typeof capabilitySurface>)=>models.implemented.some(manifest=>capabilitySurface(manifest)===surface);
  const canMakeVideo=models.implemented.some(isCreateVideoWorkflow);
  const upscale=models.implemented.find(manifest=>manifest.id==="nvidia-vfx-upscale");
  const localReady=input.localReady??input.ready;
  // Installed tools can still open their setup when a local worker is offline.
  const unifiedSwap=oneSwapTool(hosted,models);
  /* "Turn it around" opens whichever camera angles tool is offered here, and is left out without one. */
  const angles=imageTabTarget("angles",models.image,input);
  const tools=startTasks(hosted?{
    block:router("restyle"),h3effects:router("effects"),audio:router("talk"),
    replace:router("replace-character")||router("openjutsu"),motion:router("motion-transfer"),edit:router("object-swap"),
    restyle:router("restyle"),video:router("video-create"),film:router("video-create"),image:router("image-create"),
    vfx:router("video-upscale")||cloudJobs&&upscale?.routes.some(route=>route.execution==="comfy_cloud"),
  }:{
    block:hasSurface("video-effect"),h3effects:input.ready.has(FLASH_EFFECT_CLIPS_ID),
    audio:models.implemented.some(manifest=>manifest.category==="audio"||/chatterbox|lip-?sync|speech/.test(manifest.id)),
    replace:!models.gone.person&&models.implemented.some(manifest=>manifest.id==="scail2-character-replace")||roleCandidates("change","replace-person",models.implemented).length>0,
    motion:models.motionChoices.length>0,edit:models.implemented.some(isMaskedEdit)||!!routeTask("video.swap-thing",models.implemented),
    restyle:!models.gone.restyle&&hasSurface("video-effect"),video:canMakeVideo,film:canMakeVideo,image:models.image.length>0,vfx:finishing||!!upscale,
    remiximage:models.imageStudios.remix.some(manifest=>localReady.has(manifest.id)),
    adimage:models.imageStudios.marketing.some(manifest=>localReady.has(manifest.id)),
  }).filter(task=>(!hosted&&input.filmStudioInstalled)||task.href!=="#block/film")
    .filter(task=>!(hosted&&task.id==="keyframes"&&!router("keyframes")))
    .filter(task=>!(unifiedSwap&&(task.id==="swap-person"||task.id==="new-look")))
    .filter(task=>hosted||task.id!=="angles"||!!angles)
    .map(task=>task.id==="angles"&&angles?{...task,href:nativeWorkflowHash(angles)}:task)
    .map(task=>({...task,models:hosted?routerToolModels(task.id,router):toolModels(task.id,models,unifiedSwap)}))
    .map(task=>unifiedSwap&&task.id==="swap-thing"?{...task,text:"Say what should change: a person, a thing or the whole look."}:task)
    /* Upscale opens the Upscale tool on this computer; a guest has no local chain, so it takes the Router tool,
       or with Comfy Cloud jobs the cloud upscale workflow in the composer. */
    .map(task=>hosted&&task.id==="sharpen"
      ? cloudJobs?{...task,href:"#video/create",workflow:upscale?.id}:{...task,href:"#video/transform/upscale",workflow:undefined}
      : task);
  const connection:Connection|undefined=input.audience!=="guest"?undefined:input.cloud.pending?"checking":"pc-or-comfy";
  /* Home leads with the choice while nothing is connected, and lists only what works without it. */
  const homeTools=connection==="pc-or-comfy"?tasksWithoutConnection(tools):tools;
  const jobs=signedIn||!hosted&&!!(input.hasWorkers||input.cloud.connected);
  /* History: every run, in the account menu; the top bar shows Jobs only while one runs or waits (user 2026-12-07). */
  const history=jobs?["history"] as const:[];
  /* The bar is for making; managing and help live in the account menu (rule 17), Models and Nodes where the sections have them. */
  const manage=[...history,...(sections.includes("catalogue")?["models"] as const:[]),...(sections.includes("nodes")?["nodes"] as const:[])];
  const help=["guide","source"] as const;
  const account:AccountNavigation=input.hostedAccount?{
    kind:"menu",items:["profile",...manage,...help,...(signedIn?["sign-out-comfy"] as const:["connect-comfy"] as const),"sign-out"],showKeyPrivacy:signedIn,
  }:input.audience==="guest"?{kind:"sign-in"}:{
    kind:"menu",
    items:[...manage,"settings",...(signedIn?["sign-out-comfy"] as const:input.localSingleUser?[]:["sign-out"] as const),...(input.localSingleUser&&!input.remoteDevice?["quit"] as const:[])],
    showKeyPrivacy:signedIn,
  };
  const workerSetup=!hosted&&!!input.workspaceAdmin;
  /* The sections of Settings, in the list's order; only those that work for this person (rule 26). */
  const inMenu=account.kind==="menu"&&account.items.includes("settings"),phoneDoor=workerSetup&&input.localSingleUser===true&&!input.remoteDevice;
  const settingsTabs:SettingsTab[]=[accountTab];
  if(phoneDoor)settingsTabs.push({id:"phone",label:"Phone"});
  if(!hosted){
    if(workerSetup)settingsTabs.push({id:"aitext",label:"AI text"});
    settingsTabs.push({id:"chatgpt",label:"ChatGPT"});
    if(workerSetup&&developer)settingsTabs.push({id:"providers",label:"Keys"});
    if(workerSetup)settingsTabs.push({id:"members",label:"Members"});
  }
  if(hosted||workerSetup&&developer)settingsTabs.push(workersTab);
  if(inMenu)settingsTabs.push({id:"about",label:"About"});
  const ownComputerDeveloper=workerSetup&&developer&&input.localSingleUser===true;
  /* The meter reads this computer's card; the others belong to the one person on their own computer. */
  const switches:SettingsSwitch[]=[...(hosted?[]:["performance"] as const),...(input.localSingleUser?["fast-next","help-improve","developer"] as const:[]),
    ...(input.localSingleUser&&input.developerMode===true?["report"] as const:[])];
  const settings:SettingsNavigation={
    switches,tabs:settingsTabs,about:inMenu,workerSetup,phoneDoor,engineControls:ownComputerDeveloper,logs:ownComputerDeveloper,updateChannel:ownComputerDeveloper,layerModels:ownComputerDeveloper,canSignOut:account.kind==="menu"&&account.items.includes("sign-out"),
  };
  /* The website's named way out of the studio, beside Library (a phone keeps it in More); the logo leads home. */
  const site=hosted?[{label:"Download",href:`${LANDING_HASH}/download`}]:[];
  /* No free input in the top bar: Simple and Canvas are the free-input workspaces (user 2026-12-01). */
  /* A visitor without an account menu keeps "How it works" in the bar; they have no Models or Nodes to reach. */
  const barHelp=account.kind==="sign-in";
  const topBar={jobs,workspacePicker:(input.workspaceCount??0)>1,addProject:input.canCreate};
  /* The first-visit welcome belongs to the app on a computer; on the website it would cover Sign in. */
  return {sections,video,image,threeD,tools,homeTools,connection,welcome:!hosted,account,settings,topBar,barHelp,site,
    videoWorkflows:videoWorkflows.filter(manifest=>!finishing||!finishRoleOf(manifest)).map(manifest=>manifest.id),imageWorkflows:hosted?[]:models.image.map(manifest=>manifest.id),
    videoFooter:footer,imageFooter:footer};
}

export type ThreeDNavigation=ReturnType<typeof resolveMenu>["threeD"];

/** The stored graph link is scoped and validated by the editor server. */
export const runFromHash=(hash:string)=>/^#nodes\/run\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(hash)?.[1]??null;

function nodeEntry(hash:string):NodeEntry|undefined{
  const feature=/^#nodes\/feature\/([a-z0-9][a-z0-9-]{0,79})$/.exec(hash)?.[1];
  if(feature)return {kind:"feature",id:feature};
  const run=runFromHash(hash);
  if(run)return {kind:"run",id:run};
}

/** Resolves workspace navigation from an immutable snapshot. Components own drafts and events. */
export function resolveScreen(input:NavigationInput){
  const requestedHash=input.hash;
  const hosted=input.audience!=="local";
  const router:RouterAvailability=feature=>input.routerFeatures?.has(feature)??routerModelsFor(feature).length>0;
  const models=modelAvailability(input),menu=resolveMenu(input,models,router);
  // Edit Area and Change › Object swap are one job; with the H3 swap ready, every Edit Area address opens the card.
  const editFolded=!!input.requirements.changeSwap&&!models.gone.swap&&input.audience==="local"&&input.runTarget==="local";
  const redirect=editFolded&&(requestedHash==="#video/transform/edit"||/^#video\/edit(\/|$)/.test(requestedHash))?"#video/transform/swap":
    requestedHash==="#video/transform/edit"?"#video/edit":undefined;
  const hash=redirect??requestedHash;
  const root=rootViewFromHash(hash),section=sectionFromHash(hash);
  const [,part,detail,assetId]=hash.replace(/^#/,"").split("/");
  const catalogueAddress=section==="catalogue";
  const previousHash=input.models?.returnHash;
  const returnHash=previousHash&&sectionFromHash(previousHash)!=="catalogue"?previousHash:"#make";
  const overlay={
    open:root==="app"&&input.access!=="reconnect"&&(catalogueAddress||!!input.models?.open),
    returnHash,...(catalogueAddress?{closeHash:returnHash}:{}),
  };
  const topBarHref=overlay.open?"#catalogue":section==="characters"||section==="influencer"?"#studios":
    `#${section==="openjutsu"?"video":section==="imageedit"?"image":section}`;
  const catalogueManifests=overlay.open?models.catalogue.filter(manifest=>
    !manifest.mediaContract?.additionalMaskInputs?.length&&(hosted||!isSupersededLocalVideoWorkflow(manifest.id))):[];
  /* A link or an old run that names a hidden tool still opens it: its own screen says what is missing. Menus stay as they are. */
  const linked=models.catalogue.filter(manifest=>models.unrunnable.has(manifest.id)&&requestedHash.replace(/^#/,"").split("/").includes(manifest.id));
  const openable=linked.length?[...models.offered,...linked]:models.offered;
  const openJutsu=section==="openjutsu"?resolveOpenJutsu({hash,catalogue:openable,
    localReady:input.localReady??input.ready,
    ready:models.ready,hosted,experiment:input.openJutsuExperiment}):undefined;
  const modeFromHash=videoModeFromHash(hash);
  const namedVideo=section==="video"&&part&&!modeFromHash?models.catalogue.find(manifest=>manifest.id===part&&isVideoWorkflow(manifest)):undefined;
  const explicitWorkflow=section==="workflow"?models.catalogue.find(manifest=>manifest.id===part):undefined;
  const selectedVideo=namedVideo??models.catalogue.find(manifest=>manifest.id===input.selection?.workflowId&&isVideoWorkflow(manifest));
  const rememberedMode=input.selection?.videoMode;
  let videoMode=modeFromHash??(namedVideo?videoWorkflowMode(namedVideo):rememberedMode==="workflow"&&!selectedVideo?"create":rememberedMode??"create");
  const foldedEdit=editFolded&&videoMode==="edit";
  if(foldedEdit)videoMode="transform";
  if(hosted&&(videoMode==="storyboard"&&!router("video-create")||videoMode==="keyframes"&&!router("keyframes")))videoMode="create";
  const createVideo=section==="video"&&videoMode==="create";
  /* Enhance video: the ready packs that are a finishing step (manifest `role` with tool "upscale", see roles.ts), local only. */
  const finishPacks=hosted?[]:models.ready.filter(manifest=>!!finishRoleOf(manifest));
  const trim=section==="video"&&videoMode==="trim";
  const effects=section==="video"&&videoMode==="effects";
  const effectWorkflow=effects?(namedVideo&&isEffectClips(namedVideo.id)?namedVideo:models.defaultEffects):undefined;
  const effectAvailable=!!effectWorkflow&&(!hosted||supportsCloud(effectWorkflow));
  const editArea=section==="video"&&videoMode==="edit";
  const transform=section==="video"&&(videoMode==="transform"||videoMode==="replace");
  const change=videoMode==="replace"?undefined:foldedEdit?"swap":changeChoiceFromHash(namedVideo&&transform?nativeWorkflowHash(namedVideo):hash);
  const reframeRequested=transform&&change==="reframe";
  const pinnedPrevis=videoMode==="workflow"&&selectedVideo&&taskPacks("video.previs").includes(selectedVideo.id)?selectedVideo:undefined;
  const makeReal=section==="video"?pinnedPrevis:undefined;
  const studio=section==="remix"||section==="marketing"?section:undefined;
  const studioChoices=studio?models.imageStudios[studio]:[];
  const studioManifest=studio?selectReadyWorkflow(studioChoices,input.localReady??input.ready,input.selection?.workflowId,part):undefined;
  const motion=section==="motion";
  const motionChoices=hosted?models.motionChoices.filter(supportsCloud):models.motionChoices;
  const motionManifest=motion?selectReadyWorkflow(motionChoices,input.ready,input.selection?.workflowId,part):undefined;
  const localReady=input.canCreate?input.localReady??input.ready:input.ready;
  /* Change › Replace character: the person tool, on this computer only (guests keep the Router screen). A link
     `#video/transform/person/<id>` pins one workflow, as `#openjutsu/<id>` does; `#video/replace` opens it too. */
  const personPin=transform&&change==="person"?hash.replace(/^#/,"").split("/")[3]:undefined;
  const personScreen=transform&&!hosted?resolveOpenJutsu({hash:personPin?`#openjutsu/${personPin}`:"#openjutsu",catalogue:openable,
    localReady:input.localReady??input.ready,ready:models.ready,hosted,experiment:input.openJutsuExperiment}).screen:undefined;
  const person=personScreen?.kind==="composer"?personScreen:undefined;
  const reframe=transform&&!hosted?models.catalogue.find(manifest=>manifest.id===VIDEO_REFRAME_ID&&localReady.has(manifest.id)):undefined;
  const targets=resolveTarget(input,section,openJutsu);
  const threeD=section==="3d"?threeDTool(part):null;
  const namedThreeD=threeD==="image"&&detail!=="auto"?detail:undefined;
  const routerThreeD=threeD==="image"&&!namedThreeD&&router("image-to-3d");
  const cloudThreeD=models.threeDImages.filter(supportsCloud);
  const canCloudThreeD=cloudThreeD.some(manifest=>!namedThreeD||manifest.id===namedThreeD);
  const threeDTarget:RunTarget=targets.selected==="cloud"&&canCloudThreeD?"cloud":
    (hosted||targets.selected==="router")&&routerThreeD?"router":hosted?targets.selected:"local";
  const nodes=section==="nodes";
  /* Simple mode's home is the chat; its sidebar holds the projects, so it opens without one. */
  const home=requestedHash===""||requestedHash==="#";
  const chat=root==="app"&&(section==="chat"||input.workspaceMode==="simple"&&home);
  /* Canvas mode's home is its boards; like the chat it brings its own scope. */
  const board=root==="app"&&!chat&&(section==="canvas"||input.workspaceMode==="canvas"&&home);
  const projects=!chat&&!board&&!catalogueAddress&&!nodes&&(section==="projects"||!input.hasProject);
  const library=section==="library",libraryTab=part==="runs"?"runs":"assets";
  const characters=section==="characters"||section==="influencer";
  const characterTab=section==="influencer"||part==="scenes"?"scenes":"characters";
  const projectTabs=!input.hasProject||root!=="app"?null:
    library?{label:"Project content",active:libraryTab,items:libraryTabs}:
    characters?{label:"Character workspace",active:characterTab,items:characterTabs}:null;
  const block=section==="block",filmStudio=block&&part==="film";
  const blockRouter=block&&router("restyle");
  const blockTarget:RunTarget=blockRouter&&(hosted||targets.selected==="router")?"router":"local";
  const audio=section==="audio",routerAudio=audio&&router("talk");
  const audioTarget:RunTarget=hosted||(targets.selected==="router"&&routerAudio)?"router":"local";
  const runTargets=chat||board?{selected:"local" as RunTarget,choices:[]}:projects||catalogueAddress||nodes||library||characters||filmStudio?{selected:targets.selected,choices:[]}
    :block?{selected:blockTarget,choices:targets.choices.filter(choice=>choice.target==="router"?blockRouter:choice.target==="local")}
    :audio?{selected:audioTarget,choices:targets.choices.filter(choice=>
    choice.target==="local"||choice.target==="router"&&routerAudio)}
    :threeD==="image"?{selected:threeDTarget,choices:targets.choices.filter(choice=>
    choice.target==="local"||choice.target==="router"&&routerThreeD||choice.target==="cloud"&&canCloudThreeD)}
    :(reframeRequested||makeReal||studio)&&!hosted
    ? {selected:"local" as const,choices:targets.choices.filter(choice=>choice.target==="local")}
    : targets;
  const runPicker=runTargets.choices.length?{
    display:runTargetLabels[hosted&&!openJutsu&&runTargets.selected==="local"?"cloud":runTargets.selected],
    options:runTargets.choices.map(choice=>runTargetOption(choice.target,input)),
  }:null;
  const createWorkflow=createVideo
    ? selectedVideo&&selectableVideo(selectedVideo)?selectedVideo:defaultModel("video.create",models.implemented.filter(selectableVideo),input)
    : undefined;
  const images=section==="image"?openable.filter(selectableImage):[];
  const namedImage=images.find(manifest=>manifest.id===part);
  const imageWorkflow=namedImage??images.find(manifest=>manifest.id===input.selection?.workflowId)??imageTabTarget("create",models.image,input);
  const imageTab:ImageTab=section==="imageedit"?"edit":runTargets.selected==="router"||runTargets.selected==="chatgpt"?input.selection?.imageTab??"create":
    imageTabFor(imageWorkflow?.id,section);
  const editingImage=section==="imageedit";
  const imageWorkspace=input.hasProject&&root==="app"&&(section==="image"||editingImage)
    ?resolveImageWorkspaceTabs(runTargets.selected,imageTab,models.image,router,input):null;
  const layers=editingImage&&part==="layers";
  const editAssetId=editingImage?(layers?detail:part):undefined;
  const remoteEditAssetId=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(editAssetId??"")?editAssetId:undefined;
  const entry=layers?assetId:detail;
  const editEntry:{entry?:ImageEditEntry}=entry==="annotate"||entry==="modify"||entry==="relight"?{entry}:{};
  const previsSelected=!!pinnedPrevis&&pinnedPrevis.id===models.previs?.id;
  const makeRealEntry=models.previs?{manifest:models.previs,hash:nativeWorkflowHash(models.previs)}:undefined;
  const videoTabs: {active:VideoTabId;items:VideoTab[]}|null=input.hasProject&&root==="app"&&(section==="video"||section==="openjutsu")?{
    active:section==="openjutsu"?"openjutsu":previsSelected?"makereal":videoMode==="replace"?"transform":videoMode,
    items:[
      ...(videoMode==="workflow"&&!previsSelected&&selectedVideo
        ?[videoTab("workflow",section==="openjutsu"?nativeWorkflowHash(selectedVideo):undefined,"workflow")]:[]),
      ...(!hosted||router("video-create")?[videoModeTab("storyboard")]:[]),
      ...(!hosted||router("keyframes")?[videoModeTab("keyframes")]:[]),
      videoModeTab("create"),
      ...(input.requirements.editArea?[videoModeTab("edit")]:[]),
      videoModeTab("transform"),
      ...(!(models.gone.person&&input.runTarget!=="router")&&(!hosted||router("openjutsu"))?[videoTab("openjutsu","#openjutsu")]:[]),
      ...(makeRealEntry?[videoTab("makereal",makeRealEntry.hash)]:[]),
      ...(models.effects||hosted&&router("effects")?[videoModeTab("effects")]:[]),
      ...(input.requirements.trim==="ready"?[videoModeTab("trim")]:[]),
      ...(finishPacks.length?[videoModeTab("enhance")]:[]),
    ],
  }:null;

  function tabs(){
    if(!input.hasProject||root!=="app")return null;
    if(videoTabs)return {active:videoTabs.active,items:videoTabs.items.map(item=>item.id)};
    if(imageWorkspace)return {active:imageWorkspace.active,items:imageWorkspace.items.map(item=>item.id)};
    if(projectTabs)return {active:projectTabs.active,items:projectTabs.items.map(item=>item.id)};
    if(section==="3d")return {active:threeD&&menu.threeD.tools.some(tool=>tool.id===threeD)?threeD:"overview",items:menu.threeD.tabs.map(tab=>tab.id)};
    return null;
  }

  function screen():ResolvedScreen{
    if(root!=="app")return {kind:"standalone",root};
    if(chat)return {kind:"chat",threadId:section==="chat"?part:undefined};
    if(board)return {kind:"canvas",boardId:section==="canvas"?part:undefined};
    if(catalogueAddress)return {kind:"catalogue"};
    if(nodes)return hosted?{kind:"nodes",target:"cloud"}:{kind:"nodes",target:"local",entry:nodeEntry(hash)};
    if(projects)return {kind:"projects"};
    if(library)return libraryTab==="runs"?{kind:"library",tab:"runs",linkedRunId:detail}:{kind:"library",tab:"assets"};
    if(characters){
      const editors=hosted||!input.canCreate?[]:models.imageStudios.remix.filter(manifest=>localReady.has(manifest.id));
      const imageEditor=selectReadyWorkflow(editors,localReady,taskPacks("image.edit")[0]);
      return {kind:"characters",tab:characterTab,imageEditor};
    }
    if(filmStudio)return !hosted&&input.filmStudioInstalled?
      // The studio hands a shot to the same Grey-block-to-video delivery the generator uses,
      // so the two screens never pick different Make-it-real targets.
      {kind:"film-studio",delivery:input.canCreate&&models.previs?{kind:"previs",manifest:models.previs}:undefined,filmTools:filmTools(models.implemented)}:
      /* The website says its own words, not the general "is in the app" card (ownWords). */
      hosted?{kind:"missing",title:"Film Studio runs on your computer",text:"Making films needs your own computer. Here you can watch one that was made in it.",next:{href:"#home/journal/the-last-crossing",label:"Watch The Last Crossing"},ownWords:true}:
      missing("Film Studio is unavailable here","You can draw a layout and make a shot in Block.","#block","Open Block");
    if(block){
      if(blockTarget==="router")return {kind:"block",delivery:{kind:"router"}};
      if(hosted)return missing("Block is unavailable here","Choose a tool with a Comfy Router model.");
      if(!input.canCreate)return {kind:"block"};
      if(models.previs)return {kind:"block",delivery:{kind:"previs",manifest:models.previs}};
      const depth=models.implemented.find(manifest=>localReady.has(manifest.id)&&manifest.audioPolicies.includes("mute")&&
        ["source_video","depth_video"].every(id=>manifest.inputs.some(port=>port.id===id&&port.type==="video"&&port.required)));
      if(depth)return {kind:"block",delivery:{kind:"depth",manifest:depth}};
      if(!catalogueReady(input))return {kind:"checking"};
      return missing("Block cannot make a clip yet",input.developerMode?"Check the local previs and depth workflows in Models.":"Something for it is still missing on this computer. Models shows what.","#catalogue","Open Models");
    }
    /* A tool this computer cannot complete, opened by its address: why, and what works instead. */
    const cannot=(tool:string)=>missing(`${tool} cannot run on this computer`,"It needs add-ons that CreativeField cannot install, so make a new clip in Create Video instead.","#video/create","Create Video");
    if(openJutsu&&models.gone.person&&!linked.length&&input.runTarget!=="router"&&part!=="cloud")return cannot("OpenJutsu");
    if(openJutsu)return {kind:"openjutsu",selection:openJutsu.screen};
    if(studio&&hosted)return missing(studio==="remix"?"Remix Studio runs on this computer":"Ad Studio runs on this computer","Open the local app to use its image editing workflows.");
    if(layers||hosted&&remoteEditAssetId)return {kind:"fotofield",assetId:editAssetId,...editEntry};
    const target=runTargets.selected;
    if(audio&&target==="router"&&routerAudio)return {kind:"router",feature:"talk"};
    if(audio&&hosted)return missing("Audio is unavailable here","Choose an available tool from All tools.");
    if(section==="3d"){
      if(part&&!menu.threeD.tools.some(tool=>tool.id===threeD))return missing("This 3D tool is unavailable","Choose a tool from the 3D workspace.","#3d","3D overview");
      if(!input.canCreate)return {kind:"missing",title:"3D tools require creator access",text:"Ask your workspace administrator for creator access to open the 3D workspace."};
      if(target==="chatgpt")return {kind:"chatgpt-unavailable"};
      if(threeD!=="image")return {kind:"3d",tool:threeD??"overview",assetId:detail};
      if(target==="router"&&routerThreeD)return {kind:"router",feature:"image-to-3d",assetId};
      if(!catalogueReady(input))return {kind:"checking"};
      const choices=hosted||target==="cloud"?cloudThreeD:models.threeDImages;
      const selected=namedThreeD?choices.find(manifest=>manifest.id===namedThreeD):
        selectReadyWorkflow(choices,target==="local"?localReady:input.ready);
      if(selected)return {kind:"3d",tool:"image",manifest:selected,choices,assetId};
      if(namedThreeD||hosted)return missing("This 3D workflow is unavailable","Choose an available tool from the 3D workspace.");
      return missing("No image-to-3D workflow loaded","Check Models for available workflows and their requirements.","#catalogue","Open Models");
    }
    const feature=cloudFeature(section,videoMode,imageTab,change);
    const dedicated=section==="video"&&(["storyboard","keyframes","trim","workflow","enhance"].includes(videoMode)||change==="reframe");
    const routerScreen=target==="router"&&!dedicated&&(!namedVideo||createVideo||editArea||transform||effects);
    const hasRouter=feature!=="unsupported"&&routerScreen&&router(feature);
    const workflowIds=section==="workflow"?(explicitWorkflow?[explicitWorkflow.id]:[]):section==="image"?images.map(manifest=>manifest.id):openable.filter(manifest=>section!=="video"||isVideoWorkflow(manifest)).map(manifest=>manifest.id);
    const availability=routeState({section,hash,mode:videoMode,workflowIds,canCreate:input.canCreate,
      catalogueKnown:catalogueReady(input),video:hasRouter||!!createWorkflow,
      effects:hasRouter||effectAvailable,
      motion:hasRouter||!!motionManifest,
      image:hasRouter||!!(studio?studioManifest:imageWorkflow),
      audioKnown:input.requirements.audio!=="checking",audio:input.requirements.audio==="ready",
      trimKnown:input.requirements.trim!=="checking",trim:input.requirements.trim==="ready"});
    const named=section==="workflow"||section==="image"&&!!part||section==="video"&&!!part&&!modeFromHash;
    if(named&&!catalogueReady(input))return {kind:"checking"};
    if((named||section==="video"&&modeFromHash==="transform")&&availability.kind==="missing")return availability;
    if(target==="chatgpt"&&(section==="video"||motion))return {kind:"chatgpt-unavailable"};
    if(trim&&hosted&&input.requirements.trim==="unavailable")return missing("Video editing is temporarily unavailable here","Try another tool from All tools.");
    if(trim&&!hosted&&target==="router"&&(!named||namedVideo))return {kind:"router",feature:"unsupported"};
    if(target==="chatgpt"&&(section==="image"||editingImage))return {
      kind:"chatgpt",feature:imageTab==="angles"?"image-angles":imageTab==="relight"?"image-relight":"image-edit",
      assetId:remoteEditAssetId,
    };
    if(hasRouter)return {kind:"router",feature,assetId:remoteEditAssetId};
    if(routerScreen&&feature!=="unsupported"&&!router(feature)&&hosted)return missing("This tool is unavailable here","Choose a tool with a Comfy Router model.");
    if(routerScreen&&(createVideo||editArea||transform||effects||motion||section==="image"||editingImage)&&feature!=="unsupported")return {kind:"router",feature};
    if(motion&&hosted&&catalogueReady(input)&&!motionManifest)return missing("Motion Control uses Comfy Router here","Choose Comfy Router in Run on to transfer motion.");
    if(availability.kind!=="screen")return availability;
    if(section==="video"&&videoMode==="workflow"&&target==="router"&&!hosted&&!makeReal)return {kind:"router",feature:"unsupported"};
    if(hosted&&named){
      const manifest=explicitWorkflow??models.catalogue.find(candidate=>candidate.id===part);
      if(target!=="cloud"||!manifest||!supportsCloud(manifest)){
        return missing("This workflow is unavailable here","Choose a workflow that can run on your Comfy account.");
      }
    }
    if(explicitWorkflow)return {kind:"workflow",manifest:explicitWorkflow};
    if(studio&&studioManifest)return {kind:studio,manifest:studioManifest,choices:studioChoices};
    if(motionManifest)return {kind:"motion",manifest:motionManifest,workflowIds:motionChoices.map(manifest=>manifest.id)};
    if(section==="video"){
      if(videoMode==="storyboard")return {kind:"storyboard",boardId:detail,target:hosted?"router":target==="cloud"?"cloud":"local"};
      if(videoMode==="keyframes")return {kind:"keyframes",target:target==="local"?"local":"router"};
      if(trim)return {kind:"trim",assetId:detail};
      if(videoMode==="enhance")return finishPacks.length?{kind:"enhance",packs:finishPacks,assetId:detail}
        :missing("Enhance is not ready here",hosted?"Enhance runs on this computer.":"Models shows what is still missing to make a clip sharper, bigger or smoother.",hosted?"#make":"#catalogue",hosted?"All tools":"Open Models");
      if(editArea)return {kind:"edit-area",assetId:detail,ready:input.requirements.editArea};
      if(makeReal)return {kind:"make-real",manifest:makeReal};
      if(effectAvailable)return {kind:"effects",manifest:effectWorkflow};
      if(transform){
        if(reframeRequested&&!reframe)return hosted
          ? missing("Reframe runs on this computer","Choose a Transform tool available through Comfy Router.")
          : missing("Reframe is not ready here","Check the local HyperFlow Reframe workflow in Models.","#catalogue","Open Models");
        if(change==="upscale"||change==="cutout")return missing("This tool uses Comfy Router","Choose Comfy Router in Run on to open this tool.");
        const wantsPerson=change==="person"||videoMode==="replace";
        // With the one Swap tool, a person or a new look is a swap too: old links open it.
        const unifiedSwap=oneSwapTool(hosted,models);
        if(unifiedSwap&&(wantsPerson||change==="restyle"||change==="swap"))return {kind:"transform",choice:"swap",reframe,unifiedSwap:true};
        if(change==="swap"&&models.gone.swap)return cannot("Swap a thing");
        if(wantsPerson&&models.gone.person)return cannot("Replace character");
        if(change==="restyle"&&models.gone.restyle)return cannot("New look");
        return {kind:"transform",choice:wantsPerson&&person?"person":change&&change!=="person"?change:"motion",reframe,person,unifiedSwap};
      }
      const workflow=createVideo?createWorkflow:selectedVideo;
      return {kind:"video",mode:videoMode,workflowId:workflow?.id,change};
    }
    if(section==="image")return {kind:"image",tab:imageTab,workflowId:imageWorkflow?.id};
    if(editingImage)return {kind:"imageedit",assetId:editAssetId,...editEntry};
    return {kind:section as NamedScreen};
  }

  /* The chat and the canvas bring their own scope and input: the top bar keeps only brand, Jobs and the account. */
  const resolvedScreen=screen(),layout:"studio"|"simple"|"canvas"=resolvedScreen.kind==="chat"?"simple":resolvedScreen.kind==="canvas"?"canvas":"studio";
  if(layout!=="studio")menu.topBar={...menu.topBar,addProject:false};
  /* The chat keeps Home and Library; Canvas is this computer's (rule 81). A screen lights the place whose menu holds it. */
  const places:PlaceId[]=layout==="simple"?["home","library"]:["home","image","video",
    ...(menu.threeD.canOpenMenu?["3d" as const]:[]),...(hosted?[]:["audio" as const]),"fotofield",
    ...(!hosted&&input.filmStudioInstalled?["filmstudio" as const]:[]),...(hosted?[]:["canvas" as const]),"library"];
  /* The screen's own place when the bar has it, else the place whose menu holds it. */
  const own:PlaceId|undefined=section==="3d"?"3d":section==="imageedit"?"fotofield":section==="block"&&requestedHash.startsWith("#block/film")?"filmstudio":undefined;
  const activePlace:PlaceId|null=overlay.open||layout==="simple"?null:layout==="canvas"?"canvas":own&&places.includes(own)?own:
    ["image","imageedit","remix","marketing","characters","influencer","3d"].includes(section)?"image":
    ["video","openjutsu","motion","block"].includes(section)?"video":section==="audio"?(hosted?"video":"audio"):section==="library"?"library":"home";
  const connection:Connection|undefined=hosted&&resolvedScreen.kind==="storyboard"?"pc":menu.connection;
  const brandHref=input.desktopApp?"#make":LANDING_HASH;
  return {requestedHash,redirect,brandHref,section,layout,places,activePlace,connection,screen:resolvedScreen,tabs:tabs(),menu,topBarHref,runTargets,runPicker,overlay,catalogueManifests,makeRealEntry,imageWorkflow,videoTabs,projectTabs,finishPacks,
    imageTabs:section==="image"&&imageWorkspace?.active?{...imageWorkspace,active:imageWorkspace.active}:null,
    /** The workflows a screen may offer: without those this computer cannot complete. */
    manifests:openable,
     access:input.access??"ready",
    /** Node names, file names and checksums in the workflow list: Developer Mode only. */
    plainCatalogue:input.developerMode!==true};
}

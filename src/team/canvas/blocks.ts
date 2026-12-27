import {mapPictureMentions} from "../prompt-reference";
/** Canvas mode: what each Workbench block runs. A block never has a model list or a graph of its own:
 *  it names a task of the shared router (`TASKS` / `routeTask`), and its runs come from the same request builders as
 *  the Studio panels (`imageRunBodies`, `videoRunBody`). A model added to a task later appears on the canvas by itself. */
import {editPickerOrder} from "../../image/editor/edit-routes";
import {characterSheetControls,characterSheetPrompt} from "../../capabilities/character-sheet";
import {MAX_PICTURES} from "../../capabilities/reference-ports";
import {framePicture} from "../../capabilities/prompt-subject";
import {keyframeModels} from "../keyframe-run";
import {gapText,type ToolGap} from "../tool-gap";
import {frameControls} from "../../capabilities/frame-controls";
import {formatControls,formatShape} from "./video-format";
import {viewChoices,viewPresets} from "./view-set";
import {runShape} from "../run-shape";
import {roleCandidates,roleOf} from "../../capabilities/roles";
import {routeTask,taskPacks,type TaskId} from "../../capabilities/tasks";
import type {CapabilityManifestV2,Control} from "../../capabilities/types";
import {defaultImageDraft,imageRunBodies} from "../../image/image-state";
import {defaultDraft,submissionIntent} from "../state";
import {imageTo3DWorkflows} from "../three-d/tools";
import {restylePresentation,transformCandidates} from "../transform-video-state";
import {videoImagePorts,videoRunBody} from "../video-request";
import {inputsOf,isBlock,isMedia,type BlockItem,type BlockType,type Board,type MediaItem,type MediaKind} from "./board";
import {TURN_NOTE} from "./turnaround";
import {FOUR_K,fourKDrawSize} from "./four-k";

type Manifest=CapabilityManifestV2;
export type ExtractTab="color"|"material";
/** What a block runs: a router task, or a tool the app already chooses by its manifests (Make 3D like the 3D tool,
 *  Restyle like Change › New look), or Extract's colours read in the browser. */
export type BlockTask=TaskId|"model.from-image"|"video.restyle"|"image.style"|"model.views"|"video.views"|"video.replace"|"video.keyframes";

/** A Workbench block, as the + handle menu and Insert (+) list it. */
export type BlockDef={type:BlockType;label:string;/** One line in the menu. */line:string;/** What may be wired in. */accepts:MediaKind[];max:number;prompt:"required"|"optional"|"none";placeholder:string};
export const BLOCKS:readonly BlockDef[]=[
  {type:"create",label:"Create",line:"A new picture from words",accepts:[],max:0,prompt:"required",placeholder:"Describe the picture"},
  {type:"modify",label:"Modify",line:"Change a picture with words; more pictures guide it",accepts:["image","model"],max:MAX_PICTURES,prompt:"required",placeholder:`Describe your changes. Use @1 to @${MAX_PICTURES} for the pictures`},
  {type:"style",label:"Style",line:"Learns the style of 2 to 4 wired pictures or a saved style of up to 30 (a small LoRA) and makes a new picture in it",accepts:["image"],max:4,prompt:"required",placeholder:"What to make in this style"},
  {type:"view",label:"New view",line:"The same thing from other angles, four at once or one chosen: from a picture (more pictures of it help with the sides it does not show), a clip (four moments, redrawn sharp) or a 3D card (with its picture: repainted like it)",accepts:["image","model","video"],max:4,prompt:"none",placeholder:""},
  {type:"variate",label:"Variate",line:"Colourways or new forms of a design",accepts:["image","model"],max:1,prompt:"none",placeholder:""},
  {type:"swap",label:"Material swap",line:"Puts the material of the second picture on a part of the first",accepts:["image"],max:2,prompt:"optional",placeholder:"Which part (e.g. the seat cushion)"},
  {type:"render",label:"Render drawing",line:"Turns a sketch or drawing into a realistic render that follows its lines",accepts:["image"],max:1,prompt:"optional",placeholder:"What it is and what it is made of"},
  {type:"tryon",label:"Try on",line:"Puts garments or products on a person: picture 1 is the person, the others what they wear or hold",accepts:["image"],max:MAX_PICTURES,prompt:"optional",placeholder:"How to wear or hold it (optional)"},
  {type:"extract",label:"Extract",line:"Colours and material swatches",accepts:["image"],max:1,prompt:"optional",placeholder:"Which materials (e.g. leather upper, rubber sole)"},
  {type:"make3d",label:"Make 3D",line:"A 3D model of the subject of a picture",accepts:["image"],max:1,prompt:"none",placeholder:""},
  {type:"animate",label:"Animate",line:"A clip from words, one picture, key frames (2 to 4 pictures, joined), a turntable of a person from a 3D card, or a clip with its subject replaced by a picture",accepts:["image","model","video"],max:4,prompt:"optional",placeholder:"Describe the motion"},
  {type:"keyframes",label:"Keyframes",line:"Studio's Keyframes panel: 2 to 4 pictures on a timeline, a transition between each, one seamless clip with sound",accepts:["image"],max:4,prompt:"none",placeholder:""},
  {type:"extend",label:"Extend video",line:"Adds the next seconds, starting where the clip ends",accepts:["video"],max:1,prompt:"optional",placeholder:"Describe what happens next"},
  {type:"iterate",label:"Restyle video",line:"The same motion in the look of a picture",accepts:["video","image"],max:2,prompt:"optional",placeholder:"Describe the new look"},
];
export const blockDef=(type:BlockType)=>BLOCKS.find(def=>def.type===type)!;
/** Replace subject's order: the swap router's own order first (DOC-2191), everything else after. */
const swapRank=(manifest:Manifest)=>{const index=taskPacks("video.swap-thing").indexOf(manifest.id);return index<0?99:index;};
/** What Replace subject changes when no words name it. */
export const REPLACE_TARGET="the person";
/** Animate from one picture: camera presets, as one sentence after the words (empty: the model decides). */
export const CAMERA_MOVES=[{id:"",label:"Auto",words:""},{id:"zoom-in",label:"Zoom in",words:"The camera slowly pushes in toward the subject."},{id:"zoom-out",label:"Zoom out",words:"The camera slowly pulls back from the subject."},
  {id:"crane-up",label:"Crane up",words:"The camera cranes slowly upward."},{id:"crane-down",label:"Crane down",words:"The camera cranes slowly downward."},
  {id:"pan-left",label:"Pan left",words:"The camera pans slowly to the left."},{id:"pan-right",label:"Pan right",words:"The camera pans slowly to the right."}] as const;
export const cameraMove=(block:Pick<BlockItem,"params">)=>CAMERA_MOVES.find(move=>move.id===block.params.camera)?.words??"";
/** A 3D card wired into a picture block (Modify, Variate, Animate) stands for the picture of its current camera view:
 *  it counts as a picture here and is rendered from its saved angle when the block runs. New view keeps it a model.
 *  A clip wired into a block that takes no clips (Modify, Style, Make 3D…) stands for the frame where it is stopped, the
 *  same way (user 2026-12-07: "use this paused frame of the video as the new input"); the frame is taken when it runs. */
export const pictureInputs=(block:Pick<BlockItem,"block">,inputs:readonly MediaItem[]):MediaItem[]=>{
  const takesClips=takesKind(block.block,"video");
  return inputs.map(item=>item.kind==="model"&&block.block!=="view"?({...item,kind:"image" as const,fromModel:true} as MediaItem)
    :item.kind==="video"&&!takesClips?({...item,kind:"image" as const,fromClip:true} as MediaItem):item);
};
/** Whether a block takes this kind of card as it is. */
export const takesKind=(type:BlockType,kind:MediaKind)=>!!BLOCKS.find(def=>def.type===type)?.accepts.includes(kind);
/** Whether a block can be fed this card: as it is, or a clip as its stopped frame where the block takes pictures. */
export const canFeed=(type:BlockType,kind:MediaKind)=>takesKind(type,kind)||(kind==="video"&&takesKind(type,"image"));
/** A picture that stands for a clip's stopped frame (pictureInputs). */
export const isClipFrame=(item:MediaItem)=>!!(item as MediaItem&{fromClip?:boolean}).fromClip;

/** Describe a 3D card's saved camera orbit in plain photography terms so image editors lock its exact perspective. */
export function describe3DCamera(camera?:MediaItem["camera"]):string{
  const az=(((camera?.azimuth??0)%360)+540)%360-180,el=Math.round(camera?.elevation??0);
  const horiz=Math.abs(az)<18?"front view":Math.abs(az)>155?"back view":az>=18&&az<=72?"front-left three-quarter view":az<=-18&&az>=-72?"front-right three-quarter view":az>72&&az<=115?"left side profile view":az<-72&&az>=-115?"right side profile view":az>115?"back-left three-quarter view":"back-right three-quarter view";
  const vert=el<=-12?`low-angle view looking up from ${Math.abs(el)}° below`:el>=15?`high-angle view looking down from ${el}° above`:"eye-level";
  const proj=camera?.projection==="orthographic"?"orthographic ":"";
  return `${proj}${vert}, ${horiz}`;
}

/** Holistic 3D-view perspective lock: when a Modify/Render block receives both a 3D card and a reference photo
 *  (in either wire order), place the rendered 3D camera angle first (@Image 1 = geometry/perspective anchor) and the
 *  reference photo second (@Image 2 = materials/identity), and inject the camera-angle geometry-lock prompt. */
export function prepare3DViewRun(block:BlockItem,wired:readonly MediaItem[],rendered:readonly MediaItem[]):{block:BlockItem;inputs:MediaItem[]}{
  if(block.block!=="modify"&&block.block!=="render")return {block,inputs:[...rendered]};
  const modelIdx=wired.findIndex(item=>item.kind==="model");
  const hasPhoto=wired.some(item=>item.kind==="image");
  if(modelIdx<0||!hasPhoto||rendered.length!==wired.length)return {block,inputs:[...rendered]};
  const order=[modelIdx,...wired.map((_,i)=>i).filter(i=>i!==modelIdx)];
  const reordered=order.map(i=>rendered[i]);
  const oldToNew=new Map<number,number>();
  order.forEach((oldIdx,newIdx)=>oldToNew.set(oldIdx+1,newIdx+1));
  const rawUser=mapPictureMentions(block.prompt.trim(),(slot,m)=>{
    const mapped=oldToNew.get(slot);
    return mapped?`@Image ${mapped}`:m;
  });
  const viewDesc=describe3DCamera(wired[modelIdx].camera);
  const lock=`Repaint this 3D render in @Image 1 (${viewDesc}) so it looks exactly like the real subject in @Image 2 with its exact materials, colours, textures, surface details and lighting. Strictly preserve the exact 3D camera angle, perspective, silhouette and framing of @Image 1.`;
  return {block:{...block,prompt:rawUser?`${lock} ${rawUser}`:lock},inputs:reordered};
}

/** The router task a block runs with these inputs, or "palette" for Extract's colours (read in the browser, no run). */
export function blockTask(block:Pick<BlockItem,"block"|"params">,inputs:readonly MediaItem[]):BlockTask|"palette"|undefined{
  const images=inputs.filter(item=>item.kind==="image").length,videos=inputs.filter(item=>item.kind==="video").length;
  switch(block.block){
    case "create":return "image.create";
    /* Two or more pictures: one picture's look or parts onto another (A/B 2026-12-07, image.combine). */
    case "modify":return images>=2?"image.combine":images?"image.edit":"image.create";
    case "view":return inputs.some(item=>item.kind==="model")?"model.views":inputs.some(item=>item.kind==="video")?"video.views":images?"image.views":undefined;
    case "variate":return images?"image.edit":undefined;
    case "swap":return images>=2?"image.edit":undefined;
    case "render":return images?"image.edit":undefined;
    case "tryon":return images>=2?"image.tryon":undefined;
    case "style":return images>=2?"image.style":undefined;
    case "extend":return videos?"video.from-image":undefined;
    case "extract":return !images?undefined:block.params.tab==="material"?"image.material":"palette";
    case "make3d":return images?"model.from-image":undefined;
    /* Replace subject: a clip and a picture; the person of the clip becomes the picture's. */
    case "animate":return videos===1?(images===1&&block.params.mode!=="clip"?"video.replace":images===1?"video.from-image":undefined):images>=2?"video.first-last":images===1?"video.from-image":"video.create";
    case "iterate":return videos===1&&images===1?"video.restyle":undefined;
    /* Keyframes: Studio's Keyframes tool as a node, on its own models and its storyboard pipeline (keyframe-run.ts). */
    case "keyframes":return images>=2?"video.keyframes":undefined;
  }
}

/** Numbered picture inputs (a video model's scene guide is not one). */
const imagePorts=(manifest:Manifest)=>videoImagePorts(manifest).imagePorts;
/** The ready models a block can use with these inputs, the router's choice first. A model must take every
 *  picture wired in, so Modify with four pictures lists only models with four picture inputs. */
export function blockModels(task:BlockTask,ready:readonly Manifest[],inputs:readonly MediaItem[],block?:BlockType):Manifest[]{
  if(block==="modify"){
    const available=ready.filter(m=>m.canvasModify!==false);
    if(task==="image.edit"||task==="image.combine"){
      // A second wire must not hide an editor that can still accept every image.
      const editors=blockModels("image.edit",available,inputs);
      const declared=available.filter(m=>m.canvasModify===true&&imagePorts(m).length>=inputs.filter(i=>i.kind==="image").length);
      return [...new Set([...editors,...declared,...(task==="image.combine"?blockModels(task,available,inputs):[])])];
    }
    return blockModels(task,available,inputs);
  }
  if(task==="model.from-image")return imageTo3DWorkflows([...ready]);
  if(task==="video.keyframes")return keyframeModels(ready);
  if(task==="video.restyle")return transformCandidates([...ready]).restyle.map(restylePresentation);
  /* Replace subject: a ready local replacement workflow that takes a clip and a picture. */
  if(task==="video.replace")return ready.filter(m=>m.category==="replacement"&&m.coverage.local==="implemented"&&m.inputs.some(p=>p.type==="video"&&p.required)&&imagePorts(m).length>=1)
    /* The product's one swap tool on this computer first (Swap a thing, DOC-2191: it swaps a person, a thing or the look by
       name), then the person swap by role: in two canvas runs the person swap rebuilt the source person. */
    .sort((a,b)=>swapRank(a)-swapRank(b)||Number(roleOf(b)?.task==="replace-person")-Number(roleOf(a)?.task==="replace-person")||imagePorts(a).length-imagePorts(b).length);
  /* New view of a 3D card: the image editor that repaints each render against the picture (as Studio's True angles). */
  if(task==="model.views"||task==="video.views")return blockModels("image.edit",ready,[{id:"r",kind:"image",assetId:"",x:0,y:0,w:1,h:1},{id:"p",kind:"image",assetId:"",x:0,y:0,w:1,h:1}]);
  /* Style: a workflow that trains on the pictures it is given (its manifest has a training-steps control). */
  if(task==="image.style")return ready.filter(m=>m.controls.some(c=>c.id==="train_steps")&&imagePorts(m).length>=2);
  /* Key frames send one clip per pair of pictures, so a first-and-last model needs only two picture inputs. */
  const pictures=inputs.filter(item=>item.kind==="image").length,needed=task==="video.first-last"?Math.min(pictures,2):pictures;
  /* The router's list (a trial pack first, CREATIVEFIELD_IMAGE_TRIAL), then packs whose own manifest role names this task (a model this computer adds). */
  /* New view from a picture (user 2026-12-12: "open it up ... other models if the user wants to (e.g. multi view)"): the
     views models first as before, then the camera-angle packs (their own presets) and every other image editor (told the
     camera moves, view-set.ts). The default stays the first. */
  /* Create with a picture wired in (user 2026-12-14: "create lost all models, just ideogram is left; modify still has
     it"): the create models that take pictures come first, then every image editor Modify offers for that many pictures. */
  const widened=task==="image.views"?[...taskPacks("image.angles",ready),...taskPacks("image.edit",ready),...taskPacks("image.combine",ready),...taskPacks("image.modify",ready)]
    :task==="image.create"&&pictures>0?[...taskPacks(pictures>=2?"image.combine":"image.edit",ready),...taskPacks("image.edit",ready),...taskPacks("image.combine",ready)]:[];
  const routed=[...new Set([...taskPacks(task,ready),...widened])],order=[...routed,...roleCandidates("create",task,ready).map(m=>m.id).filter(id=>!routed.includes(id))],fits=(m:Manifest)=>imagePorts(m).length>=needed;
  const candidates=ready.filter(m=>order.includes(m.id)&&fits(m)).sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id));
  if(task==="image.edit")return [...editPickerOrder(candidates,model=>model)];
  const first=routeTask(task,candidates)?.pack;
  return first?[first,...candidates.filter(m=>m.id!==first.id)]:candidates;
}
export function blockModel(task:BlockTask,ready:readonly Manifest[],inputs:readonly MediaItem[],picked?:string,block?:BlockType){
  const list=blockModels(task,ready,inputs,block);
  return list.find(m=>m.id===picked)??list[0];
}

/** The quick choices a block shows (Aspect ratio, Resolution, Length), from the model's own
 *  controls (rule 66): never a setting the model does not have. */
export function blockControls(manifest:Manifest|undefined):Control[]{
  if(!manifest)return [];
  const {size,aspect,length}=frameControls(manifest),train=manifest.controls.find(c=>c.id==="train_steps");
  /* Style: how strongly the learned look is applied, on a workflow that trains or loads a trained style. */
  const strength=train||manifest.controls.some(c=>c.binding?.transform==="style_lora_file")?manifest.controls.find(c=>c.id==="strength"):undefined;
  /* Make 3D: Mesh detail, from the 3D model's own detail control (as the 3D tool's detail select). */
  const detail=manifest.category==="3d"?manifest.controls.find(c=>c.id in MESH_DETAIL):undefined;
  return [aspect,size,length,train,strength,detail].filter((control):control is Control=>!!control);
}
/** Mesh detail per 3D model control: Low poly, Balanced, Highest. */
export const MESH_DETAIL:Record<string,number[]>={octree_resolution:[192,256,384],face_count:[15000,40000,120000]};
export const MESH_DETAIL_NAMES=["Low poly","Balanced","Highest"];
/** A block's value for a quick control when the person has not picked one: the model's default, except New view, which
 *  makes four views at 4 MP (MiniMax H3 Image defaults to 12 MP, three times slower; the A/B ran at 4 MP). */
export function controlDefault(block:Pick<BlockItem,"block">,control:Control){
  return block.block==="view"&&control.id==="megapixels"&&(control.options??[]).map(Number).includes(4)?4:control.default;
}
/** The values a quick control offers: its options, or a few whole numbers inside its range. */
export function controlChoices(control:Control):Array<string|number>{
  if(control.options?.length)return [...control.options];
  if(control.id==="train_steps")return [80,150,300].filter(v=>v>=(control.min??0)&&v<=(control.max??v));
  if(control.id==="strength")return [0.5,0.75,1].filter(v=>v>=(control.min??0)&&v<=(control.max??v));
  if(control.id in MESH_DETAIL)return MESH_DETAIL[control.id].filter(v=>v>=(control.min??0)&&v<=(control.max??v));
  if(control.type!=="integer"&&control.type!=="number")return [];
  const min=control.min??1,max=control.max??min,picks=[3,5,8,10,15].filter(v=>v>=min&&v<=max);
  return picks.length?picks:[min];
}

/** New view: the views the chosen model offers (an angles pack's presets, or the camera moves for an image editor). */
export const blockViews=(manifest:Manifest|undefined)=>viewChoices(manifest).map(view=>({id:view.id,label:view.title}));

/** Extract, Material tab: one flat swatch per named material, each its own run on the image editor. */
export const materialParts=(text:string)=>text.split(/[,;\n]/).map(part=>part.trim()).filter(Boolean).slice(0,6);
/** Material swap: the second picture's material on a named part of the first, nothing else changed. */
/** Try on: picture 1 is the person; pictures 2 to n are put on them, worn or held, each keeping its design. */
export function tryOnPrompt(words:string,pictures:number){
  const items=Array.from({length:Math.max(1,pictures-1)},(_,index)=>`image ${index+2}`),list=items.length>1?`${items.slice(0,-1).join(", ")} and ${items.at(-1)}`:items[0];
  /* Each item where it belongs: "wearing or holding" let the model hold headphones in the hands, and a list of examples
     (glasses, a bag) made it add those too. The person is kept whole, head and face included. */
  return `Put the items from ${list} on the person from image 1, each in the place it is made for on the body. Add nothing else. `
    +`Keep the person from image 1 exactly as they are: `
    +`their head, face, hair, body, proportions and pose, the parts of their outfit the items do not cover, the background and the light. `
    +`Each item keeps its exact design, shape, colours, logos and materials and sits naturally, with real folds, contact and shadows.${words.trim()?` ${words.trim()}`:""}`;
}
export function swapPrompt(part:string){
  const target=part.trim()||"the main surface of the object";
  return `Replace the material of ${target} in image 1, and only ${target}, with the material shown in image 2: its colour, texture, grain, weave and finish. Every other part of the object keeps its own material and colour. Keep the shape, seams, stitching, proportions, lighting, shadows, camera and everything else of image 1 exactly as they are.`;
}
/** Render drawing: how closely the result follows the lines (continuous geometric mapping + prompt strength). */
export const DRAWING_INFLUENCE=[{id:"strict",label:"Strict (90%)",words:"Follow the drawing exactly: the same outline, proportions, perspective and every drawn detail."},
  {id:"high",label:"High (75%)",words:"Follow the drawing's silhouette, proportions and major contours closely; refine fine materials and lighting."},
  {id:"balanced",label:"Balanced (60%)",words:"Follow the drawing's shape, proportions and perspective; refine and resolve its details."},
  {id:"loose",label:"Loose (30%)",words:"Use the drawing as a loose guide for the idea and composition; design the details freely."}] as const;

export function drawingInfluenceValue(influence:string|number|boolean|undefined):number{
  if(typeof influence==="number"&&Number.isFinite(influence))return Math.max(0.2,Math.min(1,influence));
  if(influence==="loose")return 0.3;
  if(influence==="balanced")return 0.6;
  if(influence==="high")return 0.75;
  return 0.9;
}

/** Map geometric Drawing Influence onto real sampler/control parameters declared by the model manifest. */
export function drawingInfluenceControls(manifest:Manifest,influence:string|number|boolean|undefined):Record<string,number>{
  const u=drawingInfluenceValue(influence);
  const out:Record<string,number>={};
  const round2=(v:number)=>Math.round(v*100)/100;
  for(const c of manifest.controls){
    if(c.id==="denoise")out.denoise=round2(Math.max(0.25,Math.min(0.95,1-0.65*u)));
    else if(c.id==="control_strength"||c.id==="strength")out[c.id]=round2(Math.max(0.25,Math.min(0.95,0.25+0.7*u)));
    else if(c.id==="steps"){
      const min=c.min??2,max=c.max??12,def=Number(c.default??8);
      if(u>=0.85)out.steps=Math.min(max,Math.max(def,10));
      else if(u<=0.35)out.steps=Math.max(min,Math.min(def,6));
    }
  }
  return out;
}
/** How finished the render is (colour blocking, highlights and shadows, realistic). */
export const RENDER_FINISH=[{id:"realistic",label:"Realistic",words:"into a photorealistic product render on a clean studio background, with real materials, soft studio light and natural shadows."},
  {id:"shaded",label:"Shaded",words:"into a clean shaded concept rendering: crisp colour on the drawn shapes with highlights and shadows, still an illustration, on a plain background."},
  {id:"blocking",label:"Colour blocking",words:"into a colour-blocked drawing: flat, clean colour fills on the drawn shapes, no shading, on a plain background."}] as const;
export function renderPrompt(block:Pick<BlockItem,"prompt"|"params">){
  const influence=DRAWING_INFLUENCE.find(level=>level.id===block.params.influence)??DRAWING_INFLUENCE[0];
  const finish=RENDER_FINISH.find(level=>level.id===block.params.finish)??RENDER_FINISH[0];
  const subject=block.prompt.trim();
  return `Turn the drawing in image 1 ${finish.words} ${influence.words}${subject?` It shows ${subject}.`:""} No pencil lines, paper texture or sketch marks remain.`;
}
/** The words of a Material swatch run (materialPrompt), as a turn reads them: a swatch is a new thing, never a version of its picture. */
export const isMaterialPrompt=(text:string)=>/^Extreme close-up macro photograph of .+ of the object in @Image 1: the material fills the entire square frame/.test(text);
export function materialPrompt(part?:string){
  const what=part?`the ${part}`:"the main material";
  return `Extreme close-up macro photograph of ${what} of the object in @Image 1: the material fills the entire square frame edge to edge, seen straight on and evenly lit, showing its true colour, weave, grain and finish as a flat seamless texture. Only the material surface: no outline of the object, no edges, no background, no shadow, no text.`;
}

/** Variate (Color and Form tabs): one run per variation, each its own instruction on the image editor. */
export type VariateTab="color"|"form";
const COLORWAYS=["a deep navy and off-white colourway","an earthy olive, tan and cream colourway","a monochrome charcoal colourway with one bright accent","a warm terracotta and sand colourway","a cool ice-blue and silver colourway","a forest green and burnt orange colourway","a black, white and signal yellow colourway","a soft pastel sage and blush colourway"];
export const FORMS=[{id:"simpler",label:"Simpler"},{id:"complex",label:"More complex"},{id:"organic",label:"More organic"},{id:"geometric",label:"More geometric"},{id:"bolder",label:"Bolder proportions"}] as const;
const FORM_WORDS:Record<string,string>={simpler:"simpler and more reduced, with fewer parts and cleaner surfaces",complex:"more detailed and complex, with more parts and layered surfaces",organic:"more organic, with flowing curves and soft transitions",geometric:"more geometric, with crisp planes, straight edges and precise radii",bolder:"bolder, with exaggerated proportions and a stronger stance"};
export const variateCount=(block:Pick<BlockItem,"params">)=>[1,2,4].includes(Number(block.params.count))?Number(block.params.count):2;
/** Shared-prefix optimization for multi-run Variate batches: keep upstream image encoding & steps identical across
 *  runs 1..N so ComfyUI reuses encoded latents/VAE features, and skip redundant per-run LLM prompt expansion. */
export function sharedPrefixControls(
  manifest:Manifest,
  base:Record<string,string|number|boolean>,
  count:number,
  explicit:Record<string,string|number|boolean>={},
):Record<string,string|number|boolean>{
  if(count<=1)return base;
  const hasImprove=manifest.controls.some(c=>c.id==="improve_prompt");
  return {
    ...base,
    ...(hasImprove&&explicit.improve_prompt===undefined?{improve_prompt:false}:{}),
  };
}
export function variationPrompts(block:Pick<BlockItem,"params">){
  const count=variateCount(block);
  if(block.params.tab==="form"){
    const words=FORM_WORDS[String(block.params.form??"organic")]??FORM_WORDS.organic;
    return Array.from({length:count},(_,index)=>`Redesign the object in @Image 1 as a new design variation${count>1?` (variation ${index+1} of ${count}, different from the others)`:""}: make its form ${words}. It stays the same kind of product. Keep its colours, materials, lighting, camera angle and background.`);
  }
  return COLORWAYS.slice(0,count).map(colourway=>`Recolour the object in @Image 1 in ${colourway}. Keep its exact form, construction, materials, lighting, camera angle and background; change only the colours.`);
}

/** Key frames (as in our Keyframes tool): one prompt per transition; an empty one uses the block's words. */
export const segmentPrompt=(block:Pick<BlockItem,"prompt"|"params">,index:number)=>String(block.params[`segment_${index+1}`]??"").trim()||block.prompt;

/** New view of a 3D card: the angles it is rendered from (Studio's True angles views), four by default. */
export const MODEL_VIEW_SETS:Record<string,readonly string[]>={four:["left-45","right-45","high","low"],eight:["high-left","high","high-right","left-45","right-45","low-left","low","low-right"]};

/** A size in megapixels named in K (1 MP is about 1K, 4 MP 2K), with a word at either end of the model's range.
 *  `beyond`: a larger choice follows (4K), so the model's largest is not the most detail. */
export function sizeLabel(megapixels:number,choices:readonly number[],beyond=false){
  const {label,hint}=sizeTag(megapixels,choices,beyond);
  return hint?`${label} · ${hint}`:label;
}
/** The same size as a tag: "2K" and its quiet hint ("fastest"), for the Resolution tags of a block. A picture size
 *  is named by its step (1K, 1.5K, 2K, 4K); `exact` keeps the measured K for a clip's sizes (0.6K, 0.9K, 1.2K). */
export function sizeTag(megapixels:number,choices:readonly number[],beyond=false,exact=false):{label:string;hint?:string}{
  const k=exact?Math.round(Math.sqrt(megapixels)*10)/10:sizeStep(megapixels),low=Math.min(...choices),high=Math.max(...choices);
  return {label:`${k}K`,hint:megapixels===low&&low!==high?"fastest":megapixels===high&&low!==high&&!beyond?"most detail, slower":undefined};
}
/** The four picture sizes a block offers, in K (user 2026-12-14: "1k 1.5k 2k 4k", only those the model has). */
export const SIZE_STEPS=[1,1.5,2,4] as const;
/** How far a size (megapixels) is from a step (K), as a ratio: 2.8K sits as far from 2K as from 4K. */
const stepGap=(megapixels:number,step:number)=>Math.abs(Math.log(Math.sqrt(megapixels)/step));
/** The step a size is named by: the nearest; a tie goes to the smaller, faster one. */
export function sizeStep(megapixels:number):number{
  return SIZE_STEPS.reduce<number>((best,step)=>stepGap(megapixels,step)<stepGap(megapixels,best)-1e-9?step:best,SIZE_STEPS[0]);
}
/** A model's sizes, at most one per step: the one nearest each step (MiniMax H3 Image's 4, 6, 8, 12, 20 MP give 2K
 *  and 4K). `fourK`: the card's own 4K choice takes that step. */
export function sizeSteps(choices:readonly number[],fourK=false):number[]{
  const best=new Map<number,number>();
  for(const megapixels of [...choices].sort((a,b)=>a-b)){
    const step=sizeStep(megapixels);if(fourK&&step===4)continue;
    const had=best.get(step);if(had===undefined||stepGap(megapixels,step)<stepGap(had,step)-1e-9)best.set(step,megapixels);
  }
  return [...best.values()].sort((a,b)=>a-b);
}
/** The tag a saved size stands for on this model: itself when the model shows it, otherwise the nearest tag (a size
 *  kept from another model, or one between two steps such as 8 MP on MiniMax H3 Image). */
export function nearestSize(value:number,shown:readonly number[]):number{
  return shown.length&&!shown.includes(value)?shown.reduce((best,size)=>Math.abs(Math.log(size/value))<Math.abs(Math.log(best/value))-1e-9?size:best):value;
}
/** Smart Dropper (key Y): copy the style, colours or setting of one picture onto another, with no prompt. */
export type DropperAspect="style"|"colors"|"environment";
export function dropperPrompt(aspect:DropperAspect){
  if(aspect==="colors")return "Recolour the object in @Image 1 with the colour palette of @Image 2. Keep its exact form, materials, lighting, camera angle and background.";
  if(aspect==="environment")return "Place the object from @Image 1 into the setting, lighting and atmosphere of @Image 2, with matching light and shadows. Keep the object itself unchanged.";
  return "Render the object in @Image 1 in the visual style, rendering technique and finish of @Image 2. Keep the form and composition of @Image 1.";
}

/** Everything wired into a block is named @1 to @4, in wire order; our models number pictures only
 *  (@Image 1 …). So @n becomes the n-th input's place among the pictures, and a wired clip is "the video". */
export function promptMentions(prompt:string,inputs:readonly Pick<MediaItem,"kind">[]=[]){
  return mapPictureMentions(prompt,(digit,match)=>{
    // Long labels already refer to packed images (including the 3D camera reorder).
    if(match.toLowerCase().startsWith("@image"))return match;
    const index=Number(digit)-1,item=inputs[index];
    if(!inputs.length)return `@Image ${digit}`;
    if(!item)return match;
    if(item.kind!=="image")return "the video";
    return `@Image ${inputs.slice(0,index).filter(other=>other.kind==="image").length+1}`;
  });
}

export type BlockProblem={text:string;tone:"info"|"error";/** The tool Install brings (ToolInstall.tsx). */install?:Manifest};
/** A block's problem before it can run, in the words of its one missing step (rule 26), and whether it waits for input or has an error. */
/** `catalogue` (every workflow) names the tool that is missing; `gapOf` says why it cannot run (tool-gap.ts). */
export function blockProblemDetail(block:BlockItem,inputs:readonly MediaItem[],model:Manifest|undefined,catalogue:readonly Manifest[]=[],gapOf:(tool:Manifest)=>ToolGap=()=>"files"):BlockProblem|null{
  const def=blockDef(block.block),task=blockTask(block,inputs);
  const need=block.block==="keyframes"?"Connect 2 to 4 pictures as keyframes":block.block==="iterate"?"Connect a video and a picture":block.block==="extend"?"Connect a video":block.block==="style"?"Connect 2 to 4 pictures of one style":block.block==="view"?"Connect a picture or a 3D card":"Connect a picture";
  /* Modify with no picture makes one from its words (image.create, blockTask), as Animate makes a clip from words:
     a long prompt written into an empty Modify block runs instead of waiting on "Connect a picture" (user 2026-12-13). */
  if(def.max&&!inputs.length&&block.block!=="animate"&&block.block!=="modify")return {text:need,tone:"info"};
  if(!task)return {text:need,tone:"info"};
  if(task==="palette")return null;
  /* Rendering a 3D card needs no model; repainting the renders does (only when its picture is wired too). */
  if(task==="model.views"&&!inputs.some(item=>item.kind==="image"))return null;
  if(!model){
    const tool=blockModel(task,catalogue,inputs,undefined,block.block),gap=tool&&gapOf(tool);
    return tool&&gap?{text:gapText(tool,gap),tone:"error",...(gap==="files"?{install:tool}:{})}:{text:"No ready model for this yet. Set one up in Models",tone:"error"};
  }
  const has3DRepaint=block.block==="modify"&&inputs.some(item=>(item as MediaItem&{fromModel?:boolean}).fromModel)&&inputs.some(item=>item.kind==="image"&&!(item as MediaItem&{fromModel?:boolean}).fromModel);
  if(def.prompt==="required"&&!block.prompt.trim()&&!has3DRepaint)return {text:block.block==="create"||!inputs.length?"Describe the picture":"Describe your changes",tone:"info"};
  if(block.block==="animate"&&!inputs.length&&!block.prompt.trim())return {text:"Describe the clip or connect a picture",tone:"info"};
  return null;
}
export function blockProblem(block:BlockItem,inputs:readonly MediaItem[],model:Manifest|undefined,catalogue:readonly Manifest[]=[],gapOf?:(tool:Manifest)=>ToolGap):string|null{
  return blockProblemDetail(block,inputs,model,catalogue,gapOf)?.text??null;
}

export type RunScope={projectId:string;workerId:string;idempotencyKey:string;threadId:string;seed:number;/** A saved style's LoRA key (style-lora.ts). */styleKey?:string};
/** Where the block's inputs go: pictures fill the model's picture inputs in wire order, a video its video input. */
export function blockInputs(manifest:Manifest,inputs:readonly MediaItem[]){
  const pictures=imagePorts(manifest),videos=manifest.inputs.filter(port=>port.type==="video"),out:Record<string,string>={};
  const images=inputs.filter(item=>item.kind==="image");
  images.forEach((item,index)=>{const port=pictures[index];if(port)out[port.id]=item.assetId;});
  /* A model that needs every picture input (Style trains on thirty) repeats the pictures given to fill them. */
  if(images.length)pictures.forEach((port,index)=>{if(port.required&&!out[port.id])out[port.id]=images[index%images.length].assetId;});
  inputs.filter(item=>item.kind==="video").forEach((item,index)=>{const port=videos[index];if(port)out[port.id]=item.assetId;});
  return out;
}

/** The `/runs` bodies one press of a block's arrow sends: each a normal run filed under the board, so it is in the
 *  Library and Jobs like any other. Extract › Material sends one run per named material. */
/** A `/runs` body as the blocks send it. */
export type RunBody={projectId:string;workerId:string;idempotencyKey:string;capabilityId:string;threadId:string;inputs:Record<string,string>;controls:Record<string,unknown>;[key:string]:unknown};
export function blockRunBodies(block:BlockItem,inputs:readonly MediaItem[],manifest:Manifest,catalogue:Manifest[],scope:RunScope):RunBody[]{
  /* Resolution 4K draws at the model's largest size; the board enlarges the result afterwards (four-k.ts). */
  /* A picture runs at the size its tag shows: a saved size the model has no tag for goes to the nearest one (clips keep theirs). */
  const chosen=(c:Control)=>{const value=block.params[c.id]??(block.block==="view"?controlDefault(block,c):undefined);
    if(c.id==="megapixels"&&value===FOUR_K)return fourKDrawSize(c);
    return c.id==="megapixels"&&typeof value==="number"&&block.block!=="animate"&&c.options?.length?nearestSize(value,sizeSteps(c.options.map(Number))):value;};
  const task=blockTask(block,inputs),quick=Object.fromEntries(blockControls(manifest).map(c=>[c.id,chosen(c)]).filter(entry=>entry[1]!==undefined));
  const wired=blockInputs(manifest,inputs),seedOf=(index:number)=>(scope.seed+index)%2147483647;
  const key=(index:number,count:number)=>count>1?`${scope.idempotencyKey}-${index+1}`:scope.idempotencyKey;
  const withThread=<T extends object>(body:T)=>({...body,threadId:scope.threadId});
  if(manifest.outputs.some(output=>output.type==="image")){
    const prompts=block.block==="extract"?(materialParts(block.prompt).length?materialParts(block.prompt):[""]).map(materialPrompt)
      :block.block==="view"?viewPresets(block,manifest,inputs).map(()=>""):block.block==="variate"?variationPrompts(block):block.block==="swap"?[swapPrompt(block.prompt)]:block.block==="tryon"?[tryOnPrompt(block.prompt,inputs.filter(item=>item.kind==="image").length)]:block.block==="render"?[renderPrompt(block)]:[promptMentions(block.prompt,inputs)];
    return prompts.flatMap((prompt,index)=>{
      const base=defaultImageDraft(manifest),preset=block.block==="view"?viewPresets(block,manifest,inputs)[index]:undefined;
      const values=Object.fromEntries(Object.entries(preset?.values??{}).filter((entry):entry is [string,string|number|boolean]=>["string","number","boolean"].includes(typeof entry[1])));
      const geo=block.block==="render"?drawingInfluenceControls(manifest,block.params.influence):{};
      const rawControls={...base.controls,...geo,...quick,...values,...(prompt?{prompt}:{}),...(manifest.controls.some(c=>c.id==="seed")?{seed:seedOf(index)}:{}),...(scope.styleKey&&manifest.controls.some(c=>c.id==="style_key")?{style_key:scope.styleKey}:{})};
      const controls=sharedPrefixControls(manifest,rawControls,prompts.length,quick);
      return imageRunBodies({projectId:scope.projectId,workerId:scope.workerId,routeId:"local",idempotencyKey:key(index,prompts.length)},manifest,{...base,controls,inputs:wired,...(preset&&manifest.presets.some(p=>p.id===preset.id)?{presetId:preset.id}:{})}).map(withThread);
    });
  }
  /* Key frames with 3 or 4 pictures: one first-and-last clip per pair of neighbours; the board joins them. */
  const pictures=inputs.filter(item=>item.kind==="image");
  if(task==="video.first-last"&&pictures.length>2)return pictures.slice(1).flatMap((end,index)=>
    blockRunBodies({...block,prompt:segmentPrompt(block,index)},[pictures[index],end],manifest,catalogue,{...scope,idempotencyKey:`${scope.idempotencyKey}-${index+1}`,seed:seedOf(index)}));
  /* Video and 3D: Create Video's own builder, which TeamComposer also uses for Make 3D. */
  const base=defaultDraft(manifest);
  /* Two key frames: Segment 1's own words when given. */
  const motion=task==="video.from-image"&&block.block==="animate"?cameraMove(block):"";
  /* Replace subject on a swap that is told what to change (its prompt is a target phrase, "jacket" by default): the
     block's words, or the person. A person swap's own instruction stays when nothing is typed. */
  const target=task==="video.replace"&&roleOf(manifest)?.task!=="replace-person"?(block.prompt.trim()||REPLACE_TARGET):"";
  const words=target||[task==="video.first-last"&&pictures.length===2?segmentPrompt(block,0):block.prompt,motion].filter(part=>part.trim()).join(" ");
  /* A clip takes its Format: the first picture's shape by default (video-format.ts). */
  const shaped=block.block==="animate"&&(task==="video.from-image"||task==="video.first-last"||task==="video.create")?formatControls(manifest,{...base.controls,...quick},block.params,pictures[0]):{};
  const draft={...base,inputs:wired,controls:{...base.controls,...shaped,...quick,...(words.trim()?{prompt:promptMentions(words,inputs)}:{})}};
  const body=videoRunBody({chosen:manifest,catalogue,draft,projectId:scope.projectId,workerId:scope.workerId,promptOn:!!words.trim()||task==="video.restyle",seed:scope.seed});
  return [withThread(submissionIntent(body,scope.idempotencyKey))];
}

/** One run from a picture itself: the task's model, the picture(s) in its
 *  picture inputs, and for the Dropper its fixed instruction. */
export type PictureAction="upscale"|"cutout"|"sheet"|DropperAspect;
export const pictureTask=(action:PictureAction):TaskId=>action==="upscale"?"image.upscale":action==="cutout"?"image.cutout":action==="sheet"?"image.sheet":"image.edit";
/** Re-render prompt for generative upscaling when the model uses a prompt control with no default (MiniMax H3 Image). */
export const UPSCALE_PROMPT="Re-render @Image 1 at higher resolution with crisp, natural fine detail and textures. Keep the exact subject, pose, composition, lighting, colours and background unchanged.";
/** A size is offered only when it has at least this many times the picture's pixels (user 2026-12-03: a 3 MP portrait
 *  "upscaled" to 4 MP came back no better, only redrawn). */
export const UPSCALE_MIN_GAIN=1.5;
/** High-resolution upscale size choices derived from a manifest's megapixels control; with the picture's pixel size,
 *  only the sizes that really enlarge it (none for a picture already near the largest). */
export function upscaleSizes(manifest:Manifest|undefined,picture?:{width:number;height:number}):Array<{id:string;label:string;megapixels:number}>{
  const opts=manifest?.controls.find(c=>c.id==="megapixels")?.options;
  const nums=(opts??[]).map(Number).filter(n=>Number.isFinite(n)&&n>0);
  const has=picture&&picture.width>0&&picture.height>0?picture.width*picture.height/2**20:0;
  if(manifest?.manualUpscale){
    const min=manifest.manualUpscale.minSide;
    return nums.filter(n=>n>=has*UPSCALE_MIN_GAIN&&(!picture||!has||Math.round(Math.min(picture.width,picture.height)*Math.sqrt(n/has))>=min))
      .map(n=>({id:`${n}mp`,label:`${n} MP`,megapixels:n}));
  }
  if(nums.some(n=>n>=8))return nums.filter(n=>(n===2||n===4||n>=8)&&n>=has*UPSCALE_MIN_GAIN).map(n=>({id:`${n}mp`,label:n===2?"2K (2 MP)":n===4?"4K (4 MP)":`${n} MP`,megapixels:n}));
  if(nums.includes(1)&&nums.includes(2))return [{id:"2K",label:"2K",megapixels:1},{id:"4K",label:"4K",megapixels:2}];
  return [];
}
/** Expected width / height ratio for a pending result placeholder, from its block ratio, owner picture or default. */
export function pendingAspect(board:Board,owner:BlockItem|MediaItem,run?:{invocation?:{capabilityId?:string;controls?:Record<string,unknown>}}):number{
  if(isMedia(owner))return owner.w>0&&owner.h>0?owner.w/owner.h:1;
  if(isBlock(owner)){
    /* The run's own size or ratio, then the block's Format. */
    const video=owner.block==="animate"||owner.block==="keyframes"||owner.block==="extend";
    const asked=video?runShape(run?.invocation?.controls)??(owner.block==="animate"?formatShape(owner.params.format):undefined):undefined;
    if(asked)return asked;
    const ratioSpec=run?.invocation?.controls?.aspect_ratio??owner.params.aspect_ratio;
    if(typeof ratioSpec==="string"){
      const match=/(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/.exec(ratioSpec);
      if(match){const ratio=Number(match[1])/Number(match[2]);if(Number.isFinite(ratio)&&ratio>0)return ratio;}
    }
    /* Modify on FLUX 3 Klein draws in the shape of the picture its words change (prompt-subject.ts); the router's
       choice for two or more pictures, so before its run is known the placeholder assumes it. */
    const wiredIn=inputsOf(board,owner.id),model=run?.invocation?.capabilityId??(owner.block==="modify"&&wiredIn.length>1?"flux2-klein-edit":undefined);
    const first=owner.block==="modify"&&wiredIn.every(item=>item.kind==="image")?wiredIn[framePicture(model,owner.prompt,wiredIn.length)]:wiredIn[0];
    if(first&&first.w>0&&first.h>0)return first.w/first.h;
    if(owner.block==="animate"||owner.block==="keyframes"||owner.block==="extend")return 16/9;
  }
  return 1;
}
export function pictureRunBodies(action:PictureAction,inputs:readonly MediaItem[],manifest:Manifest,scope:RunScope,
  /** Choices for this run (the upscale's Size), each only where the model has that control. */extra:Record<string,string|number|boolean>={}){
  const base=defaultImageDraft(manifest),prompt=action==="cutout"?undefined:action==="upscale"?(manifest.controls.some(c=>c.id==="prompt")&&!base.controls.prompt?UPSCALE_PROMPT:undefined):action==="sheet"?characterSheetPrompt({hasReference:inputs.length>0}):dropperPrompt(action);
  const sheet=action==="sheet"?characterSheetControls(manifest):{};
  const own=Object.fromEntries(Object.entries(extra).filter(([id])=>manifest.controls.some(c=>c.id===id)));
  const controls={...base.controls,...sheet,...(prompt?{prompt}:{}),...(manifest.controls.some(c=>c.id==="seed")?{seed:scope.seed}:{}),...own};
  return imageRunBodies({projectId:scope.projectId,workerId:scope.workerId,routeId:"local",idempotencyKey:scope.idempotencyKey},manifest,{...base,controls,inputs:blockInputs(manifest,inputs)}).map(body=>({...body,threadId:scope.threadId}));
}

/** Join two clips (Key frames, Continue): the qualified two-clip join, found by its inputs. */
/** Continue a clip in one run (seam and sound joined on the server): the workflow that declares `continuesVideo`. */
export const continueVideoModel=(ready:readonly Manifest[])=>ready.find(m=>!!m.continuesVideo);
/** The model that takes a wired clip itself on an Extend video block. */
export const extendModel=(block:BlockType,ready:readonly Manifest[],inputs:readonly MediaItem[])=>block==="extend"&&inputs.some(i=>i.kind==="video")?continueVideoModel(ready):undefined;
/** What a block's Model list offers: the task's models, and that one. */
export function blockChoices(task:BlockTask,ready:readonly Manifest[],inputs:readonly MediaItem[],block:BlockType):Manifest[]{
  const list=blockModels(task,ready,inputs,block),direct=extendModel(block,ready,inputs);
  return direct?[direct,...list.filter(m=>m.id!==direct.id)]:list;
}
export const joinModel=(ready:readonly Manifest[])=>ready.find(m=>m.inputs.some(p=>p.id==="first_video"&&p.type==="video")&&m.inputs.some(p=>p.id==="second_video"&&p.type==="video")&&m.outputs.some(o=>o.type==="video"));
export function joinRunBody(manifest:Manifest,catalogue:Manifest[],first:string,second:string,size:{width:number;height:number},scope:RunScope){
  const base=defaultDraft(manifest),even=(v:number)=>Math.max(64,Math.round(v/2)*2);
  const draft={...base,inputs:{first_video:first,second_video:second},controls:{...base.controls,width:even(size.width),height:even(size.height)}};
  return {...submissionIntent(videoRunBody({chosen:manifest,catalogue,draft,projectId:scope.projectId,workerId:scope.workerId,promptOn:false}),scope.idempotencyKey),threadId:scope.threadId};
}
/** Turnaround of a 3D element (turnaround.ts): Grey-block to video turns the clay clip into the subject of the picture,
 *  square, as long as the clip. Ports come from the manifest: its video input and its first picture input. */
export const turnModel=(ready:readonly Manifest[])=>blockModel("video.previs",ready,[]);
export function turnaroundRunBody(manifest:Manifest,catalogue:Manifest[],clip:string,picture:string,seconds:number,scope:RunScope){
  const base=defaultDraft(manifest),has=(id:string)=>manifest.controls.some(c=>c.id===id);
  const video=manifest.inputs.find(p=>p.type==="video")!,still=manifest.inputs.find(p=>p.type==="image")!;
  const controls={...base.controls,prompt:TURN_NOTE,...(has("aspect_ratio")?{aspect_ratio:"1:1 (Square)"}:{}),...(has("length")?{length:Math.min(15,Math.max(2,Math.ceil(seconds)))}:{}),
    ...(has("use_original_audio")?{use_original_audio:false}:{}),...(has("seed")?{seed:scope.seed}:{})};
  const draft={...base,inputs:{[video.id]:clip,[still.id]:picture},controls};
  return {...submissionIntent(videoRunBody({chosen:manifest,catalogue,draft,projectId:scope.projectId,workerId:scope.workerId,promptOn:true}),scope.idempotencyKey),threadId:scope.threadId};
}
/** The next join a chain needs, or undefined: step i joins (everything so far) with part i+1, once both exist. */
export function nextJoin(chain:{parts:string[];steps:string[]},output:(part:string)=>string|undefined){
  const index=chain.steps.length;
  if(index>=chain.parts.length-1)return undefined;
  const first=index===0?output(chain.parts[0]):output(chain.steps[index-1]),second=output(chain.parts[index+1]);
  return first&&second?{index,first,second}:undefined;
}

/** What a finished run puts on the board. */
export const outputKind=(contentType:string|undefined):MediaKind=>contentType?.startsWith("video/")?"video":contentType?.startsWith("model/")||contentType==="application/octet-stream"?"model":"image";

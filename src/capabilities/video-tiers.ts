/* Video quality tiers (user 2026-12-05), read from native-workflows/video-tiers.json. Nothing here names a workflow:
   a workflow offers tiers when its manifest has named sizes and a quality control with every tier's finish, and the
   upscale step is the best ready pack whose finish role offers the tier's option (finish-steps.ts).
   1080p renders at the draft's own size, draws it again at 2K (same seed and prompt, so it is the draft's video,
   redrawn) and scales the video down to 1080p. 2K is drawn natively at 2K on engines that proved it (video-tiers.json
   native.engines; pi-H3), else it is the draft drawn again at 2K (the tier's `fallback`). 4K upscales that 2K video.

   Tier of a draft:  draft.tier when its Finish matches the draft's (on that workflow)
                     otherwise the first tier with the draft's Finish (quality "normal" -> draft), else the default
   Choosing a tier keeps the shape (landscape, portrait, square ...) and changes the size and the Finish;
   choosing a shape keeps the tier. A non-draft tier adds its upscale step to the request at once. */
import TIERS from "../../native-workflows/video-tiers.json";
import type {CapabilityManifestV2,FinishStepRequest} from "./types";
import {finishRows,stepControls} from "./finish-steps";
import {DELIVER_FINISH,deliverSize,draftSize,finishSize,nativeSize,scaleFor} from "./finish-size";
export {DELIVER_FINISH} from "./finish-size";

type TierSize="preview"|"standard"|"native";
export type VideoTier={id:string;label:string;/** Its name on the Create panel's level switch (video-level.tsx). */level?:string;note:string;size:TierSize;finish:string;upscale?:{option:string;scale:number};
  /** How the tier draws on an engine without a proven native draw (video-tiers.json native.engines). */
  fallback?:{size:TierSize;finish:string;note:string}};
export const VIDEO_TIERS=TIERS.tiers as VideoTier[];
export const DEFAULT_TIER=TIERS.default;
const NATIVE_ENGINES:readonly string[]=TIERS.native.engines;
type Size={width:number;height:number};
type TierManifest=Pick<CapabilityManifestV2,"controls"|"resolutions">&{engine?:string};

/** Whether an engine draws natively at 2K (proven on the bench, video-tiers.json native.engines). */
export const drawsNative=(engine?:string)=>!!engine&&NATIVE_ENGINES.includes(engine);
/** A tier as it draws on this workflow: its own way, or its fallback where the engine has no native 2K. */
export function tierOn(manifest:{engine?:string},tier:VideoTier):VideoTier{
  if(tier.size!=="native"||drawsNative(manifest.engine)||!tier.fallback)return tier;
  return {...tier,...tier.fallback};
}
/** The tiers a workflow offers, each as it draws there. */
export const tiersOn=(manifest:{engine?:string})=>VIDEO_TIERS.map(tier=>tierOn(manifest,tier));

/** Whether a workflow offers tiers: it has sizes and a Finish for every tier as it draws there. */
export function offersTiers(manifest:TierManifest):boolean{
  const quality=manifest.controls.find(control=>control.id==="quality")?.options;
  return !!manifest.resolutions&&!!quality&&tiersOn(manifest).every(tier=>quality.includes(tier.finish));
}
const isPreview=(key:string)=>key.endsWith("-preview")||key.endsWith("-native");
const ratio=(size:Size)=>size.width/size.height;
const sameShape=(a:Size,b:Size)=>Math.abs(Math.log(ratio(a)/ratio(b)))<0.04;

/** The shapes a person picks from: the workflow's standard sizes. */
export function shapes(manifest:TierManifest):Array<[string,Size]>{
  return Object.entries(manifest.resolutions??{}).filter(([key])=>!isPreview(key));
}
/** The standard size of the draft's current shape. */
export function shapeOf(manifest:TierManifest,controls:Record<string,unknown>):[string,Size]|undefined{
  const now={width:Number(controls.width),height:Number(controls.height)};
  const all=shapes(manifest);
  return all.find(([,size])=>size.width===now.width&&size.height===now.height)??all.find(([,size])=>now.width>0&&now.height>0&&sameShape(size,now));
}
/** The size a tier renders at for a shape: the workflow's '-preview' (the ladder's draft size) or '-native' (2K drawn
 *  natively) size of the same shape (withLadderSizes), else the standard one. */
export function tierSize(manifest:TierManifest,shape:Size,tier:VideoTier):Size{
  const size=tierOn(manifest,tier).size;
  if(size==="standard")return shape;
  const own=Object.entries(manifest.resolutions??{}).find(([key,item])=>key.endsWith(`-${size}`)&&sameShape(item,shape))?.[1];
  return own??shape;
}
/** A workflow with "videoLadder": true gets the ladder's draft size of each of its shapes as '<shape>-preview', and on
 *  an engine that draws natively at 2K its 2K size as '<shape>-native', so these sizes live only in
 *  native-workflows/video-tiers.json. Applied where packs are loaded (server/catalogue.ts). */
export function withLadderSizes<M extends {videoLadder?:true;engine?:string;resolutions?:Record<string,Size>}>(manifest:M):M{
  if(!manifest.videoLadder||!manifest.resolutions)return manifest;
  const resolutions={...manifest.resolutions};
  for(const [key,size] of Object.entries(manifest.resolutions))if(!isPreview(key)){
    resolutions[`${key}-preview`]=draftSize(size,manifest.engine);
    if(drawsNative(manifest.engine))resolutions[`${key}-native`]=nativeSize(size);
  }
  return {...manifest,resolutions};
}

export function tierById(id:string|undefined):VideoTier{return VIDEO_TIERS.find(tier=>tier.id===id)??VIDEO_TIERS.find(tier=>tier.id===DEFAULT_TIER)!;}
/** The tier a draft is on, as it draws on this workflow: Draft when its Finish is the plain one and its chosen tier
 *  does not draw that way too (native 2K does); else its chosen tier, so a draft saved on the earlier 2K or 4K keeps
 *  that pick, drawn the current way; else the first tier with its Finish (the earlier redraw: 1080p), else the default. */
export function currentTier(manifest:TierManifest,draft:{controls:Record<string,unknown>;tier?:string}):VideoTier{
  const on=tiersOn(manifest),quality=draft.controls.quality,chosen=on.find(tier=>tier.id===draft.tier);
  if(chosen&&chosen.finish===quality)return chosen;
  const plain=on.find(tier=>tier.finish===quality);
  if(quality==="normal"&&plain)return plain;
  // the earlier 2K redraw where no tier draws it any more is 1080p: the same drawing, scaled down
  const redraw=quality==="hd-upscale"?on.find(tier=>tier.finish===DELIVER_FINISH):undefined;
  return chosen??plain??redraw??tierOn(manifest,tierById(undefined));
}
/** Controls for a tier and shape: size and Finish; everything else stays. */
export function tierControls<T extends Record<string,unknown>>(manifest:TierManifest,controls:T,tier:VideoTier,shapeKey?:string):T{
  const shape=(shapeKey?manifest.resolutions?.[shapeKey]:undefined)??shapeOf(manifest,controls)?.[1]??shapes(manifest)[0]?.[1];
  const finish=tierOn(manifest,tier).finish;
  if(!shape)return {...controls,quality:finish};
  const size=tierSize(manifest,shape,tier);
  return {...controls,width:size.width,height:size.height,quality:finish};
}
/** What a tier hands over, e.g. 2048 × 1184 for a landscape 2K: the render size, its finish (on the model's 32-pixel
 *  grid, finish-size.ts), then the tier's upscale scale. */
export function tierOutput(manifest:TierManifest,shape:Size,tier:VideoTier):Size{
  const render=tierSize(manifest,shape,tier),finish=tierOn(manifest,tier).finish;
  const redraw=finish===DELIVER_FINISH?"hd-upscale":finish;
  const scale=redraw==="hd-upscale"||redraw==="upscale"?scaleFor(redraw,render.width,render.height):1;
  const drawn=scale===1?render:finishSize(render.width,render.height,scale);
  const finished=finish===DELIVER_FINISH?deliverSize(drawn.width,drawn.height):drawn,times=tier.upscale?.scale??1;
  return {width:finished.width*times,height:finished.height*times};
}

type StepManifest=Pick<CapabilityManifestV2,"id"|"title"|"role"|"finishStep"|"controls">;
/** The tier's upscale step from the ready packs: the best one offering its option, at its scale (or the nearest scale
 *  that pack offers above it). None for the draft tier, or when no pack is ready. */
export function tierUpscaleStep(tier:VideoTier,ready:readonly StepManifest[]):FinishStepRequest|undefined{
  if(!tier.upscale)return undefined;
  const option=finishRows(ready).find(row=>row.step==="upscale")?.options.find(item=>item.option===tier.upscale!.option);
  const pack=option&&ready.find(item=>item.id===option.pack);
  if(!pack)return undefined;
  const allowed=(pack.controls.find(control=>control.id==="scale")?.options??[]).map(Number).filter(Number.isFinite).sort((a,b)=>a-b);
  const scale=allowed.length?allowed.find(value=>value>=tier.upscale!.scale)??allowed[allowed.length-1]:tier.upscale.scale;
  return {capabilityId:pack.id,controls:{...stepControls(pack),scale}};
}

const gcd=(a:number,b:number):number=>b?gcd(b,a%b):a;
/** "Landscape 16:9", "Portrait 3:4", "Square 1:1". */
export function shapeLabel(size:Size):string{
  const d=gcd(size.width,size.height),ratioText=`${size.width/d}:${size.height/d}`;
  return `${size.width>size.height?"Landscape":size.width<size.height?"Portrait":"Square"} ${ratioText}`;
}
/** The menu line for a tier on a shape: the size it hands over and its note. */
export function tierNote(manifest:TierManifest,shape:Size|undefined,tier:VideoTier):string{
  const note=tierOn(manifest,tier).note;
  if(!shape)return note;
  const out=tierOutput(manifest,shape,tier);
  return `${out.width} × ${out.height} · ${note}`;
}

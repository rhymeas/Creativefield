/* Video quality tiers (user 2026-12-05), read from native-workflows/video-tiers.json. Nothing here names a workflow:
   a workflow offers tiers when its manifest has named sizes and a quality control with every tier's finish, and the
   upscale step is the best ready pack whose finish role offers the tier's option (finish-steps.ts).
   2K and 4K render at the draft's own size and draw it again at 2K, so with the same seed and prompt they are the
   draft's video, redrawn; 4K then upscales that 2K drawing.

   Tier of a draft:  quality "normal"  -> draft
                     otherwise draft.tier, else the default (2K)
   Choosing a tier keeps the shape (landscape, portrait, square ...) and changes the size and the Finish;
   choosing a shape keeps the tier. A non-draft tier adds its upscale step to the request at once. */
import TIERS from "../../native-workflows/video-tiers.json";
import type {CapabilityManifestV2,FinishStepRequest} from "./types";
import {finishRows,stepControls} from "./finish-steps";
import {draftSize,finishSize,scaleFor} from "./finish-size";

export type VideoTier={id:string;label:string;note:string;size:"preview"|"standard";finish:string;upscale?:{option:string;scale:number}};
export const VIDEO_TIERS=TIERS.tiers as VideoTier[];
export const DEFAULT_TIER=TIERS.default;
type Size={width:number;height:number};
type TierManifest=Pick<CapabilityManifestV2,"controls"|"resolutions">;

/** Whether a workflow offers tiers. */
export function offersTiers(manifest:TierManifest):boolean{
  const quality=manifest.controls.find(control=>control.id==="quality")?.options;
  return !!manifest.resolutions&&!!quality&&VIDEO_TIERS.every(tier=>quality.includes(tier.finish));
}
const isPreview=(key:string)=>key.endsWith("-preview");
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
/** The size a tier renders at for a shape: the workflow's preview size of the same shape (the ladder's draft size,
 *  withLadderSizes), else the standard one. */
export function tierSize(manifest:TierManifest,shape:Size,tier:VideoTier):Size{
  if(tier.size!=="preview")return shape;
  const preview=Object.entries(manifest.resolutions??{}).find(([key,size])=>isPreview(key)&&sameShape(size,shape))?.[1];
  return preview??shape;
}
/** A workflow with "videoLadder": true gets the ladder's draft size of each of its shapes as '<shape>-preview', so
 *  the draft sizes live only in native-workflows/video-tiers.json. Applied where packs are loaded (server/catalogue.ts). */
export function withLadderSizes<M extends {videoLadder?:true;engine?:string;resolutions?:Record<string,Size>}>(manifest:M):M{
  if(!manifest.videoLadder||!manifest.resolutions)return manifest;
  const resolutions={...manifest.resolutions};
  for(const [key,size] of Object.entries(manifest.resolutions))if(!isPreview(key))resolutions[`${key}-preview`]=draftSize(size,manifest.engine);
  return {...manifest,resolutions};
}

export function tierById(id:string|undefined):VideoTier{return VIDEO_TIERS.find(tier=>tier.id===id)??VIDEO_TIERS.find(tier=>tier.id===DEFAULT_TIER)!;}
/** The tier a draft is on: its Finish says draft; the size no longer does, since 2K and 4K render at the draft's size. */
export function currentTier(_manifest:TierManifest,draft:{controls:Record<string,unknown>;tier?:string}):VideoTier{
  const draftTier=VIDEO_TIERS.find(tier=>tier.finish==="normal");
  if(draft.controls.quality==="normal"&&draftTier)return draftTier;
  return tierById(draft.tier);
}
/** Controls for a tier and shape: size and Finish; everything else stays. */
export function tierControls<T extends Record<string,unknown>>(manifest:TierManifest,controls:T,tier:VideoTier,shapeKey?:string):T{
  const shape=(shapeKey?manifest.resolutions?.[shapeKey]:undefined)??shapeOf(manifest,controls)?.[1]??shapes(manifest)[0]?.[1];
  if(!shape)return {...controls,quality:tier.finish};
  const size=tierSize(manifest,shape,tier);
  return {...controls,width:size.width,height:size.height,quality:tier.finish};
}
/** What a tier hands over, e.g. 2048 × 1184 for a landscape 2K: the render size, its finish (on the model's 32-pixel
 *  grid, finish-size.ts), then the tier's upscale scale. */
export function tierOutput(manifest:TierManifest,shape:Size,tier:VideoTier):Size{
  const render=tierSize(manifest,shape,tier);
  const scale=tier.finish==="hd-upscale"||tier.finish==="upscale"?scaleFor(tier.finish,render.width,render.height):1;
  const finished=scale===1?render:finishSize(render.width,render.height,scale),times=tier.upscale?.scale??1;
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
  if(!shape)return tier.note;
  const out=tierOutput(manifest,shape,tier);
  return `${out.width} × ${out.height} · ${tier.note}`;
}

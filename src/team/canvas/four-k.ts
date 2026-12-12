/* 4K on the canvas (user 2026-12-12: "canvas has just 2k max atm ... keep it default like that but open it up for 4k").
   The picture models draw at most 4 MP, which the cards call 2K. A card set to 4K draws at its model's largest size,
   then each result is enlarged by the canvas upscaler (MiniMax H3 Refine, up to 20 MP), the same one Upscale and
   Download use, to a 4K long side. The card keeps the ids of its runs that still want the step (BlockItem.fourK), so a
   board closed in between finishes it when it is opened again. A model that draws 8 MP or more itself (MiniMax H3
   Image) keeps its own sizes and needs no 4K choice. A model whose own graph finishes at 4K (Ideogram 4.6, manifest
   `nativeFourK`) shows that size as the same single 4K choice and skips the upscale. */
import type {CapabilityManifestV2,Control} from "../../capabilities/types";
import {isBlock,isMedia,type Board,type MediaItem} from "./board";

/** The Resolution value of a card set to 4K (the model's own sizes are numbers). */
export const FOUR_K="4k";
/** A 4K picture's long side, as UHD video. */
export const FOUR_K_LONG_SIDE=3840;
/** Below this many megapixels a model's largest size is not 4K of any shape. */
const NATIVE_4K_MP=8;

type Sized=Pick<CapabilityManifestV2,"controls">;
const megapixels=(model:Sized|undefined)=>(model?.controls.find(control=>control.id==="megapixels")?.options??[]).map(Number).filter(n=>Number.isFinite(n)&&n>0);

/** The size a model's own graph finishes at 4K (manifest `nativeFourK`, Ideogram 4.6: draw at 4 MP, finish at 12 MP;
 *  user 2026-12-12 "ideogram can do native 4k"). Such a card sends that size and needs no upscale. */
export function nativeFourK(model:Sized|undefined):number|undefined{
  const control=model?.controls.find(candidate=>candidate.id==="megapixels");
  return control?.nativeFourK?fourKDrawSize(control):undefined;
}
/** Whether a card on this model offers 4K: its graph finishes at 4K itself, or it draws pictures in sizes below 8 MP
 *  and an upscaler that reaches 8 MP is ready. Rule 26: never a choice that cannot run here. */
export function offersFourK(model:Pick<CapabilityManifestV2,"controls"|"outputs">|undefined,upscaler:Sized|undefined):boolean{
  const own=megapixels(model);
  if(!model||!own.length||!model.outputs.some(output=>output.type==="image"))return false;
  if(nativeFourK(model)!==undefined)return true;
  return Math.max(...own)<NATIVE_4K_MP&&megapixels(upscaler).some(n=>n>=NATIVE_4K_MP);
}
/** The size a 4K card sends: its model's largest (a native 4K finish, or the largest draw before the upscale). */
export function fourKDrawSize(control:Pick<Control,"options">):number|undefined{
  const sizes=(control.options??[]).map(Number).filter(n=>Number.isFinite(n)&&n>0);
  return sizes.length?Math.max(...sizes):undefined;
}
/** The upscale size that gives a picture of this shape a 4K long side: the smallest that reaches it, else the largest.
 *  16:9 reaches 3862 px at 8 MP; a square needs 16 MP, so it takes the next size up. */
export function fourKMegapixels(upscaler:Sized|undefined,width:number,height:number):number|undefined{
  const sizes=megapixels(upscaler).sort((a,b)=>a-b);
  if(!sizes.length)return undefined;
  const ratio=Math.max(width,height)/Math.max(1,Math.min(width,height));
  return sizes.find(n=>Math.sqrt(n*2**20*ratio)>=FOUR_K_LONG_SIDE)??sizes.at(-1);
}
/** The 4K steps due now: each card's 4K runs whose pictures are on the board. A run whose pictures have not landed
 *  waits; a failed run's id stays harmless (it never places a picture). */
export function dueFourK(board:Board):Array<{blockId:string;runId:string;pictures:MediaItem[]}>{
  const due:Array<{blockId:string;runId:string;pictures:MediaItem[]}>=[];
  for(const item of board.items){
    if(!isBlock(item)||!item.fourK?.length)continue;
    for(const runId of item.fourK){
      const pictures=board.items.filter((other):other is MediaItem=>isMedia(other)&&other.kind==="image"&&other.runId===runId);
      if(pictures.length)due.push({blockId:item.id,runId,pictures});
    }
  }
  return due;
}

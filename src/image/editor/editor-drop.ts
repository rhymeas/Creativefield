/** FotoField's material drop is the canvas's and the chat's (canvas/drop-at.ts; user 2026-12-14: one feature, one
 *  module in every workspace). It had its own path: the coarse part map under the drop, the picture's Modify model and a
 *  general instruction, so the part, the model and the result differed from the canvas's for the same picture and
 *  material. Here the picture as it looks (all visible layers) is the drop's source; the drop's answer comes back as a
 *  layer holding only what the drop changed, so the layers below stay editable. */
import {pickedRegion} from "./part-select";
import type {ObjectRegion} from "./region-tools";
import {assetUrl} from "../../team/api";
import {dropMaterialAt,dropPartAt,NO_PART_THERE} from "../../team/canvas/drop-at";
import {UNCHANGED_DROP,type DropContext} from "../../team/canvas/material-drop";
import type {PartMap} from "../part-map";
import {blankCanvas,loadBitmap} from "./bitmaps";

/** The picture changed by a drop, cut down to what changed: transparent wherever it matches `before` within `tolerance`
 *  levels (the PNG round trip and the stitch's tone match leave 1-2 levels on untouched pixels). Returns the pixels kept. */
export function changedOnly(after:Uint8ClampedArray,before:ArrayLike<number>,tolerance=2):number{
  let changed=0;
  for(let i=0;i<after.length;i+=4){
    const same=Math.abs(after[i]-before[i])<=tolerance&&Math.abs(after[i+1]-before[i+1])<=tolerance&&Math.abs(after[i+2]-before[i+2])<=tolerance;
    if(same)after[i+3]=0;else changed++;
  }
  return changed;
}

/** Drops `material` at (u, v) (0..1 of the picture) on `flat`, the picture as it looks, uploaded as `source`. `onPart`
 *  hears the part the drop lands on (to show it while the drop is made). Resolves with the changed pixels as a canvas
 *  the size of `flat`; throws a plain sentence when nothing can be done there or nothing changed. */
export async function dropOnPicture(context:DropContext,o:{
  flat:HTMLCanvasElement;source:()=>Promise<string>;u:number;v:number;whole?:boolean;material:()=>Promise<string>;
  lit?:ObjectRegion;onPart?:(map:PartMap,part:number,region?:ObjectRegion)=>void;
}):Promise<HTMLCanvasElement>{
  const source=await o.source();
  const selected=pickedRegion(o.lit,o.u,o.v,o.flat.width,o.flat.height);
  const picked=await dropPartAt(context,source,o.u,o.v,undefined,o.whole,selected);
  if(!picked)throw new Error(NO_PART_THERE);
  /* The lit region is shown again only while the drop stays on it: a wider level has its own mask. */
  o.onPart?.(picked.map,picked.part,picked.map===selected?.map&&picked.part===selected.part?selected.region:undefined);
  const made=await dropMaterialAt(context,{assetId:source,map:picked.map,part:picked.part,whole:picked.whole,material:o.material});
  const {width,height}=o.flat,{bitmap}=await loadBitmap(assetUrl(context.workspaceId,made));
  const layer=blankCanvas(width,height),c=layer.getContext("2d",{willReadFrequently:true})!;
  c.drawImage(bitmap,0,0,width,height);
  const pixels=c.getImageData(0,0,width,height);
  if(!changedOnly(pixels.data,o.flat.getContext("2d",{willReadFrequently:true})!.getImageData(0,0,width,height).data))throw new Error(UNCHANGED_DROP);
  c.putImageData(pixels,0,0);
  return layer;
}

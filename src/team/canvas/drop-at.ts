/** One material drop at a point of a picture, the same in every workspace that drops a material on a picture it shows
 *  (user 2026-12-14: "if we build a feature at one place, we use the same feature in another workspace"). The Simple
 *  chat and FotoField call it; the canvas board runs the same steps around its own placeholders (useMaterialDrop.tsx).
 *  Steps: the part at the point (SAM's levels there, the first real part, part-edges.ts), its and the material's names
 *  (prepareDrop), the edit on the drop's own model (sendDrop), and the answer pasted back seamlessly (finishDrop). */
import {assetThumbUrl,type Run} from "../api";
import {firstLevel} from "../../image/part-edges";
import {finishDrop} from "./drop-resume";
import {dropLevels} from "./drop-levels";
import {partsAt,prepareDrop,readParts,readPoint,sendDrop,type DropContext,type PartMap} from "./material-drop";
import {hoverLevels,insideLarger,isWholeLevel} from "./useMaterialDrop";

export const NO_PART_THERE="No part of the picture was found there. Drop the material on the part itself.";

/** The part a drop at (u, v) lands on: the part `shown` lit under the pointer, else `known` (a map already read for this
 *  point) when it covers the point, else the point read, else the picture's part map. A lit part gets the same level
 *  choice as an unlit one. Undefined when the picture has no part there. */
export async function dropPartAt(context:DropContext,assetId:string,u:number,v:number,known?:PartMap,whole=false,shown?:{map:PartMap;part:number}):Promise<{map:PartMap;part:number;whole:boolean}|undefined>{
  if(shown&&whole)return {map:shown.map,part:shown.part,whole:true};
  // Quick Select already showed the largest object in the grid. Do not
  // replace it with a newly requested seat or leg when the swatch lands.
  if(whole){
    const grid=known??await readParts(context,assetId);
    const part=grid&&partsAt(grid,u,v,0).at(-1);
    if(grid&&part!==undefined)return {map:grid,part,whole:true};
  }
  const map=shown?.map??(known&&partsAt(known,u,v,0).length?known:await readPoint(context,assetId,u,v)??await readParts(context,assetId));
  const all=map?partsAt(map,u,v):[];
  /* A lit top level is the whole object itself: it stays, the levels below the top do not replace it. */
  const list=shown&&all.at(-1)===shown.part?all:hoverLevels(all);
  /* The lit mask's soft edge reaches past the part map: what was lit is what changes. */
  if(shown&&!list.includes(shown.part))return {map:shown.map,part:shown.part,whole:false};
  if(!map||!list.length)return undefined;
  let level=shown?list.indexOf(shown.part):whole?list.length-1:await firstLevel(assetThumbUrl(context.workspaceId,assetId),map,list),part=list[level];
  /* A piece of one small thing in one colour means the thing, as on the canvas (drop-levels.ts). */
  if(!whole){
    const point=await readPoint(context,assetId,u,v).catch(()=>undefined);
    const lit=partsAt(map,u,v).map(p=>({map,part:p,key:assetId})),precise=point?partsAt(point,u,v).map(p=>({map:point,part:p,key:assetId})):[];
    const {levels,object}=dropLevels(lit,level,precise);
    if(object!==undefined)return {map:levels[object].map,part:levels[object].part,whole:true};
  }
  /* Whole only when the lit level is the object itself: a lone level inside a larger part of the picture is a part. */
  const inside=list.length===1&&insideLarger(await readParts(context,assetId).catch(()=>undefined),map.areas[part],u,v);
  return {map,part,whole:isWholeLevel(list.length,level,inside)};
}

/** The drop sent: names read, the edit started (`onRun` hears its run), and its answer pasted into the picture. Resolves
 *  with the new picture's asset; throws a plain sentence when the drop cannot be made or did not take. */
export async function dropMaterialAt(context:DropContext,o:{
  assetId:string;map:PartMap;part:number;whole?:boolean;
  /** The material's asset, made when needed (a desktop file is uploaded only once the part is known). */material:()=>Promise<string>;
  onRun?:(run:Run)=>void;
}):Promise<string>{
  const material=await o.material();
  const prepared=await prepareDrop(context,o.assetId,o.map,o.part,material,{whole:!!o.whole});
  const run=await sendDrop(context,{sourceAssetId:o.assetId,prepared,materialAssetId:material,scale:1});
  o.onRun?.(run);
  return finishDrop(context,o.assetId,prepared,run);
}

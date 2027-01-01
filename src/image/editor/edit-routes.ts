/** FotoField's image models, chosen from data and never from workflow ids ( step 1a).
 *  Ordered model choices come from the shared task router (src/capabilities/tasks.ts): Modify's Edit model list is
 *  `image.modify`, the detail upscale `image.detail-upscale`, the cut-out `image.cutout`. Single-function tools are the packs whose manifest
 *  declares the function in `provides`, the way Canvas finds its material drop (src/team/canvas/material-drop.ts).
 *  A new image model is a pack in native-workflows/ plus its task entry or `provides` value; no screen changes. */
import {taskPacks} from "../../capabilities/tasks";
import {blockModel} from "../../team/canvas/blocks";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {editsThroughCrop} from "../crop-edit";
import {layerBlocks} from "../layer-blocks";

type Provided = NonNullable<CapabilityManifestV2["provides"]>[number];
type Pack = {id:string;provides?:readonly string[];trial?:boolean;mask?:string;tasks?:readonly string[];role?:{task:string}};

/** Packs that declare a function in `provides`, in catalogue order; the trial pack (CREATIVEFIELD_IMAGE_TRIAL) first,
 *  as in dropRoute (src/team/canvas/material-drop.ts). A masked edit is also done by an edit model without a mask
 *  input (manifest `mask: "crop"`, src/image/crop-edit.ts): such packs follow the declared ones. */
export const providing = (catalogue:readonly Pack[],what:Provided):string[] => {
  const declared=catalogue.filter(pack=>pack.provides?.includes(what));
  const cropped=what==="masked-edit"?catalogue.filter(pack=>!pack.provides?.includes(what)&&editsThroughCrop(pack)):[];
  const packs=[...declared,...cropped];
  return [...packs.filter(pack=>pack.trial),...packs.filter(pack=>!pack.trial)].map(pack=>pack.id);
};

/** Every route FotoField runs on: `routeFor` turns a pack id into a ready route on this computer, or undefined. */
export function fotoFieldRoutes<R,P extends Pack=Pack>(catalogue:readonly P[],routeFor:(id:string)=>R|undefined){
  const all=(ids:readonly string[])=>ids.map(id=>routeFor(id)).filter((route):route is R=>!!route);
  const first=(ids:readonly string[]):R|undefined=>all(ids)[0];
  const editOptions=all(taskPacks("image.modify",catalogue));
  /* Finding, cutting, filling and redrawing parts are the shared layer blocks (src/image/layer-blocks.ts). */
  const blocks=layerBlocks(catalogue,routeFor);
  return {
    inpaint:first(providing(catalogue,"inpaint")),
    edit:editOptions[0] as R|undefined,
    editOptions,
    /** What Install brings when no editor is ready: the one a Canvas Modify block with a picture installs. */
    modifyTool:blockModel("image.edit",catalogue as unknown as readonly CapabilityManifestV2[],[{id:"p",kind:"image",assetId:"",x:0,y:0,w:1,h:1}],undefined,"modify") as unknown as P|undefined,
    segment:blocks.objects,
    precision:blocks.plate,
    maskedEdit:first(providing(catalogue,"masked-edit")),
    /** Fills a masked area from its surroundings with no prompt (LaMa): Decompose's first clean plate. */
    remove:blocks.fill,
    /** Soft edges for one object in Decompose (layer block `edges`). */
    edges:blocks.edges,
    /** Redraws the plate and completes hidden parts in Decompose (layer block `draw`). */
    draw:blocks.draw,
    /** Subject with soft alpha (extract_alpha): the cut-out task's best ready model. */
    matte:first(taskPacks("image.cutout",catalogue)),
    upscale:first(providing(catalogue,"tile-upscale")),
    detailUpscale:first(taskPacks("image.detail-upscale",catalogue)),
  };
}

/** Both Modify pickers start with the same editor when it fits. Keep the tool's own
 * fallback order (including trials) when it is unavailable. Layer redraw is a separate task. */
export function editPickerOrder<T>(options:readonly T[],manifest:(item:T)=>Pack){
  const packs=options.map(manifest);
  const preferred=taskPacks("image.edit")[0];
  const index=packs.findIndex(pack=>pack.id===preferred);
  if(index<=0)return options;
  return [options[index],...options.slice(0,index),...options.slice(index+1)];
}

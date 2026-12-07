/* Animate's Format (user 2026-12-07): a clip from a picture keeps the picture's shape unless another format is chosen.
   The square lamp had come back 16:9 because the block sent the model's default size. The formats are the model's own
   named sizes as ratios; the size itself is picked by the shared pictureShapeControls, as in Create Video. */
import {frameControls} from "../../capabilities/frame-controls";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {pictureShapeControls} from "../picture-format";

/** Keep the shape of the picture (first wired picture). The AspectGrid shows a choice that is no ratio as "Original". */
export const ORIGINAL_FORMAT="Original";
const gcd=(a:number,b:number):number=>b?gcd(b,a%b):a;
export const ratioOf=(width:number,height:number)=>{const d=gcd(width,height);return `${width/d}:${height/d}`;};

/** The Format choices for a video model with named sizes; none when it has its own aspect ratio control (that row
 *  shows instead) or only one shape. */
export function videoFormats(manifest:Pick<CapabilityManifestV2,"controls"|"resolutions">|undefined):string[]{
  if(!manifest||frameControls(manifest).aspect)return [];
  const ratios=[...new Set(Object.values(manifest.resolutions??{}).filter(s=>s.width>0&&s.height>0).map(s=>ratioOf(s.width,s.height)))];
  return ratios.length>1?[ORIGINAL_FORMAT,...ratios]:[];
}

/** The shape (width / height) a format asks for: its ratio, or for Original the picture's; undefined when neither says. */
export function formatShape(format:unknown,picture?:{w:number;h:number}):number|undefined{
  const ratio=/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(format??""));
  if(ratio)return Number(ratio[1])/Number(ratio[2]);
  return picture&&picture.w>0&&picture.h>0?picture.w/picture.h:undefined;
}

/** The controls that put a clip in its format, or nothing when the person chose the model's own aspect ratio. */
export function formatControls(manifest:Pick<CapabilityManifestV2,"controls"|"resolutions">,controls:Record<string,unknown>,params:Record<string,unknown>,picture?:{w:number;h:number}){
  const aspect=frameControls(manifest).aspect;
  if(aspect&&params[aspect.id]!==undefined)return {};
  const shape=formatShape(params.format,picture);
  return shape?pictureShapeControls(manifest,controls,shape)??{}:{};
}

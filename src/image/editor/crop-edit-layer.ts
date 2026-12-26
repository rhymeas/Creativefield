/** FotoField's side of crop, edit, paste back (src/image/crop-edit.ts,): an edit model without a mask input
 *  (manifest `mask: "crop"`) gets a crop around the selection instead of the usual padded section, and its answer is
 *  pasted back through the selection. The result is a layer with the clean selection shape as its mask (soft edge), so
 *  the picture under it stays visible everywhere else. */
import {blankCanvas,type Bitmap} from "./bitmaps";
import type {Rect} from "./ai";
import {UnchangedSelection} from "./result-change";
import {cropEditRequest,cropEditLayerPixels,type CropEditRequest,type Pixels} from "../crop-edit";

export type CropEditPlan={request:CropEditRequest;canvas:HTMLCanvasElement};

const pixelsOf=(canvas:HTMLCanvasElement):Pixels=>{
  const data=canvas.getContext("2d",{willReadFrequently:true})!.getImageData(0,0,canvas.width,canvas.height).data;
  return {data,width:canvas.width,height:canvas.height};
};
const canvasOf=(pixels:Pixels)=>{
  const canvas=blankCanvas(pixels.width,pixels.height);
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels.data),pixels.width,pixels.height),0,0);
  return canvas;
};

/** The crop to send for a selection (its bitmap is the document's size, selected where alpha is set), or undefined
 *  when the selection is empty. `flat` is the picture as it is seen. */
export function cropEditPlan(flat:HTMLCanvasElement,selection:Bitmap|undefined):CropEditPlan|undefined{
  if(!selection)return undefined;
  const sc=blankCanvas(flat.width,flat.height),ctx=sc.getContext("2d",{willReadFrequently:true})!;
  ctx.drawImage(selection,0,0,flat.width,flat.height);
  const alpha=ctx.getImageData(0,0,flat.width,flat.height).data,mask=new Uint8Array(flat.width*flat.height);
  for(let i=0;i<mask.length;i++)mask[i]=alpha[i*4+3]>127?1:0;
  const request=cropEditRequest(pixelsOf(flat),mask);
  return request&&{request,canvas:canvasOf(request.crop)};
}

/** The picture to send for a modify: a crop around the selection for a model without a mask input (`cropPlan`), or else
 *  the usual section `region` of the picture as it is seen. */
export function modifyCrop(flat:HTMLCanvasElement,region:Rect,selection:Bitmap|undefined,maskless:boolean):{crop:HTMLCanvasElement;cropPlan?:CropEditPlan}{
  const cropPlan=maskless?cropEditPlan(flat,selection):undefined;
  if(cropPlan)return {crop:cropPlan.canvas,cropPlan};
  const crop=blankCanvas(region.w,region.h);
  crop.getContext("2d")!.drawImage(flat,region.x,region.y,region.w,region.h,0,0,region.w,region.h);
  return {crop};
}

/** The model's answer pasted back: a layer over the selection and where it sits in the document. Its mask is the clean
 *  selection shape with the shared soft edge (cropEditLayerPixels), as Quick Select and the material drop make it. */
export async function cropEditLayer(result:Bitmap,flat:HTMLCanvasElement,plan:CropEditPlan):Promise<{canvas:HTMLCanvasElement;bounds:Rect}>{
  const width=result instanceof HTMLImageElement?result.naturalWidth:result.width,height=result instanceof HTMLImageElement?result.naturalHeight:result.height;
  const answer=blankCanvas(width,height);answer.getContext("2d")!.drawImage(result,0,0);
  const {box,partMask}=plan.request;
  const layer=await cropEditLayerPixels(pixelsOf(answer),pixelsOf(flat),partMask,box);
  let x0=box.w,y0=box.h,x1=-1,y1=-1;
  for(let y=0;y<box.h;y++)for(let x=0;x<box.w;x++)if(layer[(y*box.w+x)*4+3]){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
  if(x1<0)throw new UnchangedSelection();
  const patch=canvasOf({data:layer,width:box.w,height:box.h}),bounds={x:box.x+x0,y:box.y+y0,w:x1-x0+1,h:y1-y0+1};
  const canvas=blankCanvas(bounds.w,bounds.h);
  canvas.getContext("2d")!.drawImage(patch,x0,y0,bounds.w,bounds.h,0,0,bounds.w,bounds.h);
  return {canvas,bounds};
}

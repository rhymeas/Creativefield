/** Crop, edit, paste back: the shared step that lets an image model WITHOUT a mask input (manifest
 *  `mask: "crop"`) work in the masked features: Canvas material drop and FotoField's selection edit. Such a model
 *  edits a whole picture by sentence and may drift its framing (a mug moved and shrank in a real test), so the app
 *  sends it only a crop around the selection, with room for context, and pastes the result back through the
 *  selection with a soft edge. Pixels farther than the soft edge from the selection are the original's, byte for byte;
 *  inside the selection they come from the result.
 *  Geometry is the material drop's (src/team/canvas/crop-stitch.ts), the edge is the shared seamless composite
 *  (src/image/part-work.ts workSeamlessComposite). Pure pixel helpers, no canvas: the page draws them. */
import {cropFor,workSize,type Box} from "../team/canvas/crop-stitch";
import {qualifiesFor,type TrialPack} from "../capabilities/tasks";
import {workSeamlessComposite} from "./part-work";
import {edt2d,maskBounds,seamlessEdgeParams} from "./seamless-composite";

/** RGBA pixels, row by row (ImageData's layout). */
export type Pixels={data:Uint8ClampedArray;width:number;height:number};
/** What goes to the model and what pastes its answer back. */
export type CropEditRequest={
  /** The crop's box in the picture (the whole picture when the selection is large, as in the material drop). */
  box:Box;
  /** The cropped picture at the model's working size (crop-stitch.ts workSize: longer side CROP_WORK, never smaller). */
  crop:Pixels;
  /** The selection inside the box, one byte per pixel (1 = selected), at the box's size. */
  partMask:Uint8Array;
};

/** Does this pack take a selection through crop and paste back: no mask input, and it edits pictures. */
export const editsThroughCrop=(pack:Omit<TrialPack,"trial">&{mask?:string}):boolean=>pack.mask==="crop"&&qualifiesFor(pack,"image.edit");

/** Grey behind transparent pixels, as the material drop's crop (#e8e8e8): models light a cut-out cleanly against it. */
const BACKDROP=0xe8;

/** Bilinear resample with area averaging when shrinking (several taps per output pixel). */
export function resamplePixels(source:Pixels,width:number,height:number):Pixels{
  if(source.width===width&&source.height===height)return {data:new Uint8ClampedArray(source.data),width,height};
  const out=new Uint8ClampedArray(width*height*4),sx=source.width/width,sy=source.height/height;
  const tx=Math.max(1,Math.ceil(sx)),ty=Math.max(1,Math.ceil(sy)),src=source.data,sw=source.width,sh=source.height;
  const acc=[0,0,0,0];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    acc[0]=acc[1]=acc[2]=acc[3]=0;
    for(let j=0;j<ty;j++)for(let i=0;i<tx;i++){
      const fx=Math.min(sw-1,Math.max(0,(x+(i+.5)/tx)*sx-.5)),fy=Math.min(sh-1,Math.max(0,(y+(j+.5)/ty)*sy-.5));
      const x0=Math.floor(fx),y0=Math.floor(fy),x1=Math.min(sw-1,x0+1),y1=Math.min(sh-1,y0+1),ax=fx-x0,ay=fy-y0;
      const p00=(y0*sw+x0)*4,p10=(y0*sw+x1)*4,p01=(y1*sw+x0)*4,p11=(y1*sw+x1)*4;
      for(let c=0;c<4;c++)acc[c]+=(src[p00+c]*(1-ax)+src[p10+c]*ax)*(1-ay)+(src[p01+c]*(1-ax)+src[p11+c]*ax)*ay;
    }
    const p=(y*width+x)*4,n=tx*ty;
    for(let c=0;c<4;c++)out[p+c]=Math.round(acc[c]/n);
  }
  return {data:out,width,height};
}

/** The crop to send for a selection (`mask`: one byte per picture pixel, non-zero = selected), or undefined when
 *  nothing is selected. The crop is opaque: transparent pixels sit on the material drop's grey backdrop. */
export function cropEditRequest(source:Pixels,mask:Uint8Array):CropEditRequest|undefined{
  const {width,height}=source;
  const area=maskBounds(mask,width,height,1,0,0);
  if(!area)return undefined;
  const box=cropFor(area,width,height)??{x:0,y:0,w:width,h:height};
  const cut=new Uint8ClampedArray(box.w*box.h*4),partMask=new Uint8Array(box.w*box.h);
  for(let y=0;y<box.h;y++)for(let x=0;x<box.w;x++){
    const i=y*box.w+x,s=(box.y+y)*width+box.x+x,p=i*4,q=s*4,a=source.data[q+3]/255;
    for(let c=0;c<3;c++)cut[p+c]=Math.round(source.data[q+c]*a+BACKDROP*(1-a));
    cut[p+3]=255;
    partMask[i]=mask[s]?1:0;
  }
  const work=workSize(box);
  return {box,crop:resamplePixels({data:cut,width:box.w,height:box.h},work.width,work.height),partMask};
}

/** The model's answer for a crop as a layer over the box: its pixels with the clean selection shape as alpha (the same
 *  soft edge as Quick Select and the material drop; seamless-composite.ts "layer" mode). Never a per-pixel "what changed"
 *  test: where the model's value happens to equal the original that test punched speckled holes into the mask. */
export async function cropEditLayerPixels(result:Pixels,original:Pixels,partMask:Uint8Array,box:Box):Promise<Uint8ClampedArray>{
  const generated=resamplePixels(result,box.w,box.h).data,before=new Uint8ClampedArray(box.w*box.h*4);
  for(let y=0;y<box.h;y++)before.set(original.data.subarray(((box.y+y)*original.width+box.x)*4,((box.y+y)*original.width+box.x+box.w)*4),y*box.w*4);
  if(!maskBounds(partMask,box.w,box.h,1,0,0))return new Uint8ClampedArray(box.w*box.h*4);
  return workSeamlessComposite({
    generated,original:before,mask:partMask,width:box.w,height:box.h,fullWidth:original.width,fullHeight:original.height,
    cropEdges:{left:box.x>0,top:box.y>0,right:box.x+box.w<original.width,bottom:box.y+box.h<original.height},
    mode:"layer",guide:false,
  });
}

/** Paste the model's answer for a crop back into the full picture. The whole answer frame is stretched onto the box
 *  (what was sent), aligned and tone-matched against the unchanged ring, and blended through the selection with the
 *  shared soft edge (no "guide" widening: a model that drifts its framing changes everything around the part).
 *  Outside the box, and farther than the soft edge from the selection, the original's bytes are kept exactly. */
export async function pasteCropEdit(result:Pixels,original:Pixels,partMask:Uint8Array,box:Box):Promise<Uint8ClampedArray>{
  const {width,height}=original,out=new Uint8ClampedArray(original.data);
  const generated=resamplePixels(result,box.w,box.h).data,before=new Uint8ClampedArray(box.w*box.h*4);
  for(let y=0;y<box.h;y++)before.set(original.data.subarray(((box.y+y)*width+box.x)*4,((box.y+y)*width+box.x+box.w)*4),y*box.w*4);
  const bounds=maskBounds(partMask,box.w,box.h,1,0,0);
  if(!bounds)return out;
  const rgba=await workSeamlessComposite({
    generated,original:before,mask:partMask,width:box.w,height:box.h,fullWidth:width,fullHeight:height,
    cropEdges:{left:box.x>0,top:box.y>0,right:box.x+box.w<width,bottom:box.y+box.h<height},
    mode:"blend",guide:false,
  });
  /* The soft edge reaches coreGrow + feather pixels past the selection (seamless-composite.ts); beyond it the multi-band
     blend may still move a value by a step, so those pixels are put back from the original. */
  const {coreGrow,feather}=seamlessEdgeParams(bounds,width,height),reach=coreGrow+feather+1,dist=edt2d(partMask,box.w,box.h);
  for(let y=0;y<box.h;y++)for(let x=0;x<box.w;x++){
    const i=y*box.w+x;
    if(dist[i]>reach)continue;
    out.set(rgba.subarray(i*4,i*4+4),((box.y+y)*width+box.x+x)*4);
  }
  return out;
}

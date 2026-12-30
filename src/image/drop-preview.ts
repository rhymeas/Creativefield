/** Only the current in-app drag. Native dragover protects the DataTransfer payload,
 * so keep the local tile until dragend. Never fetch an arbitrary dragged URL. */
export type DropPreview={color:string;texture?:never}|{texture:string;color?:never};
let tile:HTMLImageElement|undefined;
export function startTilePreview(src?:string){
  tile=undefined;cached=undefined;
  if(!src)return;
  tile=new Image();
  tile.src=src;
}
export const dragPreview=():DropPreview|undefined=>tile?{texture:tile.src}:undefined;

// FotoField draws to an existing transparent canvas. Cap the proxy and cache it
// per hovered region so even a zoomed 4K document does no per-frame pixel work.
let cached:{mask:HTMLCanvasElement;image:HTMLImageElement;preview:HTMLCanvasElement}|undefined;
export function previewLayer(mask:HTMLCanvasElement){
  if(!tile?.naturalWidth)return;
  if(cached?.mask===mask&&cached.image===tile)return cached.preview;
  const preview=document.createElement("canvas");
  const scale=Math.min(1,768/Math.max(mask.width,mask.height));
  const w=preview.width=Math.max(1,Math.round(mask.width*scale)),h=preview.height=Math.max(1,Math.round(mask.height*scale));
  const ctx=preview.getContext("2d")!;
  const ratio=Math.max(w/tile.width,h/tile.height),tw=tile.width*ratio,th=tile.height*ratio;
  ctx.drawImage(tile,(w-tw)/2,(h-th)/2,tw,th);
  ctx.globalCompositeOperation="destination-in";
  ctx.drawImage(mask,0,0,w,h);
  cached={mask,image:tile,preview};
  return preview;
}

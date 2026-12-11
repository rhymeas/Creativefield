/* Hidden parts drawn when they are uncovered: Decompose leaves the part of a layer that one in front of it
   covers empty, and keeps what draws it. When a layer in front is moved, hidden, made see-through, deleted or put
   behind, or the covered layer itself is moved, the part is drawn once and laid under the layer's own pixels (brush
   strokes made meanwhile stay). The layer's picture is replaced in the present and in every history step that shows
   the same picture, so undo never brings the hole back and the drawing adds no undo step. */
import {useEffect,useRef,type Dispatch,type MutableRefObject,type SetStateAction} from "react";
import type {CoveredLayer} from "../layer-decompose-dom";
import {blankCanvas,getBitmap,setBitmap,sizeOf} from "./bitmaps";
import type {Doc,History,Layer} from "./doc";

/** One covered layer waiting for its part: the layers are found by picture first, by id once seen. */
export type Watch={covered:string;front:string[];complete:CoveredLayer["complete"];ids?:{covered:string;front:string[]};seen?:string};

const place=(layer:Layer,index:number)=>[layer.x,layer.y,layer.scale,layer.rotation,layer.flipX,layer.visible,layer.opacity,index].join(",");

/** Where the covered layer and the layers over it stand; null once one of them is gone. */
export function standing(doc:Doc,ids:{covered:string;front:string[]}):string|null{
  const at=(id:string)=>doc.layers.findIndex(layer=>layer.id===id);
  const all=[ids.covered,...ids.front].map(at);
  if(all.some(index=>index<0))return null;
  return all.map(index=>place(doc.layers[index],index)).join("|");
}

/** The watches whose part is now uncovered; each watch learns its layer ids the first time it finds them. */
export function uncovered(doc:Doc,watches:Watch[]):Watch[]{
  const out:Watch[]=[];
  for(const watch of watches){
    if(!watch.ids){
      const covered=doc.layers.find(layer=>layer.src===watch.covered);
      const front=watch.front.map(src=>doc.layers.find(layer=>layer.src===src)?.id);
      if(!covered||front.some(id=>!id))continue;
      watch.ids={covered:covered.id,front:front as string[]};
      watch.seen=standing(doc,watch.ids)??undefined;
      continue;
    }
    const now=standing(doc,watch.ids);
    if(now!==watch.seen)out.push(watch);
  }
  return out;
}

/** Replaces one layer picture everywhere in the history, without a new step. */
export function swapPicture(h:History,from:string,to:string):History{
  const swap=(doc:Doc):Doc=>doc.layers.some(layer=>layer.src===from)?{...doc,layers:doc.layers.map(layer=>layer.src===from?{...layer,src:to}:layer)}:doc;
  return {...h,past:h.past.map(swap),present:swap(h.present),future:h.future.map(swap)};
}

export function useUncoverCompletion(deps:{doc:Doc|null;alive:MutableRefObject<boolean>;setHist:Dispatch<SetStateAction<History|null>>;
  clearThumbs:()=>void;refreshBitmaps:()=>void;toast:(text:string)=>void}){
  const watches=useRef<Watch[]>([]);
  const {doc}=deps;
  useEffect(()=>{
    if(!doc||!watches.current.length)return;
    const due=uncovered(doc,watches.current);
    if(!due.length)return;
    watches.current=watches.current.filter(watch=>!due.includes(watch));
    for(const watch of due){
      const layer=doc.layers.find(one=>one.id===watch.ids?.covered);
      if(!layer)continue;
      deps.toast(`Filling in the hidden part of ${layer.name}…`);
      void watch.complete().then(part=>{
        if(!part||!deps.alive.current)return;
        /* The layer as it is now: its picture may have changed (a brush stroke) while the part was drawn. */
        deps.setHist(h=>{
          const live=h?.present.layers.find(one=>one.id===layer.id),bitmap=live&&getBitmap(live.src);
          if(!h||!live||!bitmap)return h;
          const size=sizeOf(bitmap);
          if(size.w!==part.width||size.h!==part.height)return h;
          const canvas=blankCanvas(size.w,size.h),ctx=canvas.getContext("2d")!;
          ctx.drawImage(bitmap,0,0);
          ctx.globalCompositeOperation="destination-over";
          ctx.drawImage(part,0,0);
          const key=`bmp:uncovered-${crypto.randomUUID()}`;
          setBitmap(key,canvas);
          return swapPicture(h,live.src,key);
        });
        deps.clearThumbs();deps.refreshBitmaps();
      });
    }
  });
  /** Watch these covered layers (by their picture keys) from now on. */
  return (next:Watch[])=>{watches.current=[...watches.current,...next];};
}

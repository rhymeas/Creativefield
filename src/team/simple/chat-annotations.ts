import {annotationGuide,annotationInstruction,type ImageAnnotation} from "../../image/annotations";
import {blankCanvas,loadBitmap} from "../../image/editor/bitmaps";
import {canvasPng} from "../../image/fast-png";
import {assetUrl,uploadAsset,type Call} from "../api";
import type {IntentChoice} from "../intent/plan";
import {notesInstruction,type ReferenceNotes} from "../intent/references";
import {mapPictureMentions} from "../prompt-reference";

/** The original stays first. FotoField's numbered guide needs the second port.
 * Never displace an attached picture to make room for it. */
export function chatAnnotations(choice:IntentChoice,words:string,ids:string[],notes:ReferenceNotes){
  const [source,...others]=ids;
  const boxes=notes[source];
  if(!boxes?.length||choice.kind!=="image-reference"||
    choice.capability.inputs.filter(port=>port.type==="image").length<=ids.length){
    return {text:words+notesInstruction(ids,notes),others};
  }
  const shift=(text:string)=>mapPictureMentions(text,slot=>{
    if(slot>=1&&slot<=ids.length)return `@Image ${slot===1?1:slot+1}`;
  });
  const mapped=boxes.map(box=>({...box,instruction:shift(box.instruction)}));
  const remaining:ReferenceNotes={};
  for(const id of others)remaining[id]=(notes[id]??[]).map(box=>({...box,instruction:shift(box.instruction)}));
  const text=annotationInstruction(mapped,shift(words))+notesInstruction([source,"",...others],remaining);
  return {text,others,guide:{source,boxes}};
}

export type GuideCache={guide?:{key:string;id:string}};

/** Retries of the same edit keep the same hidden guide asset. */
export async function chatGuide(call:Call,workspace:string,project:string,guide:{source:string;boxes:ImageAnnotation[]},cache:GuideCache){
  const key=JSON.stringify([workspace,project,guide]);
  if(cache.guide?.key===key)return cache.guide.id;
  const {bitmap,w,h}=await loadBitmap(assetUrl(workspace,guide.source));
  const original=blankCanvas(w,h);
  original.getContext("2d")!.drawImage(bitmap,0,0);
  const png=await canvasPng(annotationGuide(original,guide.boxes));
  const file=new File([png],"annotation-guide.png",{type:"image/png"});
  const {id}=await uploadAsset(call,workspace,project,file,{kind:"image",intermediate:true});
  cache.guide={key,id};
  return id;
}

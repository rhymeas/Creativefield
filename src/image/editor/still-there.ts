/** Is the thing that was to be removed still on the selection? A model can redraw it instead of removing it, which the
 *  pixel test (result-change.ts) counts as a change. The word search (concepts-client.ts) is asked for the thing on the
 *  picture before the edit and, only if it is on the selection there, on the result. Anything unsure abstains: when in
 *  doubt the edit counts as changed, because a hidden result is worse than a missing hint. */
import {findScored,wordSearchMissing} from "../concepts-client";
import {assetUrl,type Asset} from "../../team/api";
import {blankCanvas,getBitmap,loadBitmap} from "./bitmaps";
import {padRect,type Rect} from "./ai";
import {layerLooksUnchanged} from "./result-change";

/** Share of the removed instance and the found one that has to overlap (intersection over union): the same place. */
export const SAME_PLACE=.7;
/** Share of a found instance that has to lie on the selection. */
export const ON_SELECTION=.5;
/** "Still there" needs this share of the score the thing had before the edit, */
export const CLOSE_SCORE=.8;
/** and this share of its size: a small find beside the removed thing is something else. */
export const CLOSE_SIZE=.5;
/** The whole check's time limit (its stall rule): after it the finished result is shown without a verdict. */
export const CHECK_LIMIT_MS=8000;

/* A pragmatic list of removal wordings, English and German, not a grammar; a wording it misses is simply not checked.
   ai.ts requestsObjectRemoval is wider on purpose: it only routes a request, this one names the search word. */
const LEADING=/^(?:please\s+|bitte\s+)?(?:remove|delete|erase|get rid of|take out|entferne|entfernen|lösche|löschen)\s+(.+)$/i;
const AROUND=/^(?:bitte\s+)?(?:radiere\s+(.+?)\s+weg|nimm\s+(.+?)\s+raus)(?![\p{L}])/iu;
const ARTICLE=/^(?:the|a|an|this|that|these|those|selected|der|die|das|den|dem|ein|eine|einen|diese|diesen|dieses)\s+/i;
/** Words that name no findable thing. A removed background is still "background" afterwards. */
const NOTHING=/^(?:it|them|this|that|these|those|everything|selection|selected|object|thing|area|background|es|ihn|das|die|den|dies|alles|auswahl|objekt|hintergrund)$/i;

/* Relation, exception, replacement and quantity words: with one of them the phrase can name what must stay, or more
   than one thing. These lists only ever make the check abstain more, so add to them freely and never cut a phrase at one.
   NEW_THING counts in the whole instruction: what is put in its place can be found as the old thing. */
const NEW_THING=["replace","instead","add","ersetzen?","statt"];
const UNSURE=[...NEW_THING,
  "except","but","without","from","of","on","in","at","with","behind","under","next to",
  "außer","ohne","von","vom","aus","auf","im","an","am","mit","hinter","unter","neben",
  "all","every","everything","some","one of","half","both","alle","alles","jede[mnrs]?","einige","eine der","hälfte","beide",
];
const anyOf=(words:string[])=>new RegExp(`(?<!\\p{L})(?:${words.join("|")})(?!\\p{L})`,"iu");

/** The word to search for, or null when the check does not apply: only an instruction that starts with a removal. */
export function removalWord(instruction:string):string|null{
  const text=instruction.trim().replace(/\s+/g," ").replace(/[.!?\s]+$/,"");
  const around=AROUND.exec(text);
  const phrase=LEADING.exec(text)?.[1]??around?.[1]??around?.[2];
  if(phrase===undefined)return null;
  let rest=phrase.split(/[.,;:!?]|\s(?:and|und|then|dann)\s/i)[0].trim();
  if(anyOf(UNSURE).test(rest)||anyOf(NEW_THING).test(phrase))return null;
  while(ARTICLE.test(rest))rest=rest.replace(ARTICLE,"");
  return rest&&!NOTHING.test(rest)&&rest.split(" ").length<=6?rest:null;
}

export type Verdict="does-not-apply"|"abstain"|"gone"|"still";
export type Found={assetId:string;score:number};
/** Everything the check needs from outside, so it runs without a browser canvas. `selection` and each read mask are
 *  one byte per pixel (above 127 is inside) of the same small grid over the asked picture. */
export type StillThereDeps={
  picture:(when:"before"|"after")=>Promise<string>;
  ask:(assetId:string,word:string)=>Promise<Found[]|null>;
  read:(maskAssetId:string)=>Promise<ArrayLike<number>>;
  selection:ArrayLike<number>;
};

/** Intersection over union of two masks of the same grid. */
function overlap(a:ArrayLike<number>,b:ArrayLike<number>){
  let both=0,either=0;
  for(let i=0;i<a.length;i++){const x=a[i]>127,y=b[i]>127;if(x&&y)both++;if(x||y)either++;}
  return either?both/either:0;
}

async function onSelection(deps:StillThereDeps,when:"before"|"after",word:string){
  const found=await deps.ask(await deps.picture(when),word);
  if(!found)throw new Error("no answer");
  const hits:{score:number;size:number;mask:ArrayLike<number>}[]=[];
  for(const one of found){
    const mask=await deps.read(one.assetId);let size=0,inside=0;
    for(let i=0;i<mask.length;i++)if(mask[i]>127){size++;if(deps.selection[i]>127)inside++;}
    if(size&&inside>=size*ON_SELECTION)hits.push({score:one.score,size,mask});
  }
  return hits;
}

export async function stillThere(word:string|null,deps:StillThereDeps,limitMs=CHECK_LIMIT_MS):Promise<Verdict>{
  if(!word)return "does-not-apply";
  let timer:ReturnType<typeof setTimeout>|undefined,late=false;
  const check=async():Promise<Verdict>=>{
    const before=await onSelection(deps,"before",word),[was]=before;
    // With several on the selection nobody knows which one was to go: one that was kept would read as "still there".
    if(before.length!==1||late)return "abstain";
    const now=await onSelection(deps,"after",word);
    return now.some(one=>one.score>=was.score*CLOSE_SCORE&&one.size>=was.size*CLOSE_SIZE&&overlap(one.mask,was.mask)>=SAME_PLACE)?"still":"gone";
  };
  try{
    return await Promise.race([check(),new Promise<Verdict>(resolve=>{timer=setTimeout(()=>{late=true;resolve("abstain");},limitMs);})]);
  }catch{return "abstain";}
  finally{clearTimeout(timer);}
}

/** The editor's one question about a finished edit: null when it counts as changed, `{}` when the pixels look the same,
 *  `{still}` when the thing to remove is still found. `result` is the finished layer, as layerLooksUnchanged takes it. */
export async function editDidNothing(o:{
  instruction:string;flat:HTMLCanvasElement;result:HTMLCanvasElement;bounds:Rect;selection:string;
  workspaceId:string;workerId?:string;upload:(canvas:HTMLCanvasElement,kind:"image",name:string,parentId:undefined,intermediate:true)=>Promise<Asset>;
}):Promise<{still?:string}|null>{
  const {flat,result,bounds,workspaceId}=o;
  if(layerLooksUnchanged(flat,result,bounds))return {};
  const word=removalWord(o.instruction),mask=getBitmap(o.selection);
  // Without the word search nothing is uploaded: there is nothing to ask.
  if(!word||!mask||wordSearchMissing(workspaceId))return null;
  try{
    // The thing with some surroundings, so a small one stays large enough to be recognised.
    const region=padRect(bounds,flat.width,flat.height,.5,64);
    const sized=(side:number)=>{const scale=Math.min(1,side/Math.max(region.w,region.h));return blankCanvas(Math.max(1,Math.round(region.w*scale)),Math.max(1,Math.round(region.h*scale)));};
    const grid=sized(256);
    const pixels=(source:CanvasImageSource,crop?:Rect)=>{
      const ctx=blankCanvas(grid.width,grid.height).getContext("2d",{willReadFrequently:true})!;
      if(crop)ctx.drawImage(source,crop.x,crop.y,crop.w,crop.h,0,0,grid.width,grid.height);else ctx.drawImage(source,0,0,grid.width,grid.height);
      return ctx.getImageData(0,0,grid.width,grid.height).data;
    };
    const channel=(data:Uint8ClampedArray,offset:number)=>Uint8Array.from({length:data.length/4},(_,i)=>data[i*4+offset]);
    const picture=async(when:"before"|"after")=>{
      const canvas=sized(1536),ctx=canvas.getContext("2d")!,scale=canvas.width/region.w;
      ctx.imageSmoothingQuality="high";ctx.setTransform(scale,0,0,canvas.height/region.h,-region.x*scale,-region.y*canvas.height/region.h);
      ctx.drawImage(flat,0,0);
      if(when==="after"){
        if(result.width===flat.width&&result.height===flat.height)ctx.drawImage(result,0,0);
        else ctx.drawImage(result,bounds.x,bounds.y,bounds.w,bounds.h);
      }
      return (await o.upload(canvas,"image",`removal-check-${Date.now()}.png`,undefined,true)).id;
    };
    const verdict=await stillThere(word,{
      picture,selection:channel(pixels(mask,region),3),
      ask:(assetId,asked)=>findScored(workspaceId,o.workerId,assetId,asked),
      read:async id=>channel(pixels((await loadBitmap(assetUrl(workspaceId,id),false)).bitmap),0),
    });
    return verdict==="still"?{still:word}:null;
  }catch{return null;} // a canvas error: the edit counts as changed
}

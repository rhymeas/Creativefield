/** What a material let go on a picture is offered: the lit part's levels, every larger outline SAM finds at
 *  the point, and the whole object lit first when the lit part is only a piece of one small thing in one colour (a mug
 *  without its handle, a teapot's body). Without this the drop offered only what the picture's quick part map held. */
import {type PartMap} from "../../image/part-map";
import {labPixels} from "../../image/part-split";

export type Level={map:PartMap;part:number;/** The picture and read the part comes from, for its lit mask. */key:string};
/** When a wider outline is the same single thing as the lit part. The lit part is at least `share` of it (a lid or a
 *  button stays itself), its box covers at most `box` of the picture (small), it fills at least `fill` of that box (one
 *  compact body, not a lamp with its arm and chain), and at least `same` of what it adds is within `near` of the lit
 *  part's colour (CIELAB, lightness counted less: one colour in light and shadow). */
export const ONE_THING={share:0.4,box:0.25,fill:0.45,near:30,same:0.75};

const GRID=256;
const index=(map:PartMap,x:number,y:number)=>Math.floor((y+0.5)*map.size/GRID)*map.size+Math.floor((x+0.5)*map.size/GRID);
const holds=(level:Level,i:number)=>(level.map.bits[i]>>>level.part&1)===1;
const area=(level:Level)=>level.map.areas[level.part];

export function sameThing(lit:Level,wider:Level):boolean{
  const guide=wider.map.guide;
  if(!guide||lit.map.photo||wider.map.photo||area(lit)<area(wider)*ONE_THING.share)return false;
  const own:number[]=[],added:number[]=[];
  let x0=GRID,y0=GRID,x1=-1,y1=-1,count=0;
  for(let y=0;y<GRID;y++)for(let x=0;x<GRID;x++){
    const i=index(wider.map,x,y);
    if(!holds(wider,i))continue;
    count++;x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);
    (holds(lit,index(lit.map,x,y))?own:added).push(guide[i*4],guide[i*4+1],guide[i*4+2],255);
  }
  const box=(x1-x0+1)*(y1-y0+1);
  if(!own.length||!added.length||box>GRID*GRID*ONE_THING.box||count<box*ONE_THING.fill)return false;
  const mine=labPixels(own,own.length/4),more=labPixels(added,added.length/4),mean=[0,0,0];
  for(let i=0;i<mine.length;i++)mean[i%3]+=mine[i]/(mine.length/3);
  let near=0;
  for(let i=0;i<more.length;i+=3)if(Math.hypot(0.4*(more[i]-mean[0]),more[i+1]-mean[1],more[i+2]-mean[2])<=ONE_THING.near)near++;
  return near>=(more.length/3)*ONE_THING.same;
}

/** The levels offered and the one lit first. `lit` are the hover's levels (smallest first) with `current` lit; `precise`
 *  SAM's levels at the point. `object` is the index of the whole object when it was chosen for the person; a level they
 *  `stepped` to stays as they left it. */
export function dropLevels(lit:readonly Level[],current:number,precise:readonly Level[],stepped=false):{levels:Level[];level:number;object?:number}{
  const top=lit.at(-1);
  const levels=[...lit,...precise.filter(p=>!top||area(p)>area(top)*1.08)];
  if(!stepped){
    for(let k=levels.length-1;k>current;k--)if(sameThing(levels[current],levels[k]))return {levels,level:k,object:k};
    /* Already lit: the thing itself, with a smaller piece of it below. */
    if(levels.slice(0,current).some(piece=>sameThing(piece,levels[current])))return {levels,level:current,object:current};
  }
  return {levels,level:current};
}

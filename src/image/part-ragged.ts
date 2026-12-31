/* Torn pieces go (user 2026-12-10, a satin bomber jacket: "if I hover directly over the jacket it just gets sawtooth parts
   and sections of it"). SAM's smallest answer on a shiny surface follows its light and dark folds, and the value split
   can halve a jacket along its zip with the quilted lining's zigzag: pieces with a torn outline that no person would
   pick, while the clean whole jacket sits one step out. Hover takes the smallest part first, so it showed the torn ones.
   A piece's outline is measured against the same piece smoothed (a box of about 1 % of the map, cut at one half): a
   clean part (a door, a jacket, a face) is at most about 1.3 times as long, a torn one 1.5 to 2. A torn piece that lies
   inside a clean, larger part is dropped; one that is the only thing there (hair, a hedgehog's spines with no clean
   part around them) stays. A large piece (2 % of the picture or more) is also judged by its cut alone, the line where
   it meets the rest of the part that holds it: the jacket's lit half had a clean outer edge but a zigzag cut down the
   zip (1.25 to 1.9), where a car's door, window and bonnet cut at 1.14 at most. A large piece of the same colour as the
   rest of its holder (a seam split, not a colour split: the jacket's halves differ by 4 to 5 ΔE, a door's window by 20
   or more) must be cut nearly straight, as a window pane is by its frame bar (1.01). Measured on the jacket, the car's
   points and grid, and three example pictures. */
import type {PartMap} from "./part-map";

export const RAGGED={
  /** Outline length against the smoothed outline's above which a piece is torn. */
  ratio:1.4,
  /** A torn piece goes when at least this share of it lies inside one clean, larger part. */
  inside:0.9,
  /** A piece at least this share of the picture is also judged by its cut through the part holding it. */
  large:0.02,
  /** Cut length against the smoothed cut's above which a large piece is torn. */
  cut:1.25,
  /** The same for a large piece whose mean colour is this close (ΔE) to the rest of its holder: the split's SPLIT.minGap. */
  sameLook:15,sameCut:1.1,
};

type Box={area:number;x0:number;y0:number;x1:number;y1:number};
export function boxesOf(map:PartMap):Box[]{
  const {size}=map,boxes=Array.from({length:map.count},()=>({area:0,x0:size,y0:size,x1:-1,y1:-1}));
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)for(let v=map.bits[y*size+x];v;v&=v-1){
    const b=boxes[31-Math.clz32(v&-v)];
    b.area++;if(x<b.x0)b.x0=x;if(x>b.x1)b.x1=x;if(y<b.y0)b.y0=y;if(y>b.y1)b.y1=y;
  }
  return boxes;
}

/** A part's outline length against its smoothed outline's (1 = already smooth), worked out inside its box. With
 *  `within` (a larger part holding this one), only the cut through that part counts: where the piece meets the rest of it. */
export function outlineRatio(map:PartMap,part:number,box=boxesOf(map)[part],scale=128,within?:number):number{
  const {size}=map,bit=1<<part,r=Math.max(1,Math.round(size/scale)),wall=within===undefined?0:1<<within;
  if(!box||box.area===0)return 1;
  const x0=Math.max(0,box.x0-r-1),y0=Math.max(0,box.y0-r-1),x1=Math.min(size-1,box.x1+r+1),y1=Math.min(size-1,box.y1+r+1);
  const W=x1-x0+1,H=y1-y0+1,on=new Float32Array(W*H),rest=new Uint8Array(W*H);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const v=map.bits[(y+y0)*size+x+x0];on[y*W+x]=v&bit?1:0;rest[y*W+x]=wall&&v&wall&&!(v&bit)?1:0;}
  /* Box blur (2r+1), rows then columns, with running sums; the edge of the box counts as outside. */
  const across=new Float32Array(W*H),soft=new Float32Array(W*H),n=2*r+1;
  for(let y=0;y<H;y++){const row=y*W;let s=0;for(let x=0;x<=Math.min(r,W-1);x++)s+=on[row+x];
    for(let x=0;x<W;x++){across[row+x]=s/n;if(x+r+1<W)s+=on[row+x+r+1];if(x-r>=0)s-=on[row+x-r];}}
  for(let x=0;x<W;x++){let s=0;for(let y=0;y<=Math.min(r,H-1);y++)s+=across[y*W+x];
    for(let y=0;y<H;y++){soft[y*W+x]=s/n;if(y+r+1<H)s+=across[(y+r+1)*W+x];if(y-r>=0)s-=across[(y-r)*W+x];}}
  /* An outline pixel is inside with a neighbour outside; for a cut, that neighbour must lie in the holder too. */
  const held=(k:number)=>!wall||on[k]===1||rest[k]===1;
  const outline=(inside:(k:number)=>boolean)=>{let count=0;
    const out=(j:number)=>!inside(j)&&held(j);
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){const k=y*W+x;if(!inside(k))continue;
      if(!wall&&(x===0||x===W-1||y===0||y===H-1)){count++;continue;}
      if((x>0&&out(k-1))||(x<W-1&&out(k+1))||(y>0&&out(k-W))||(y<H-1&&out(k+W)))count++;}
    return count;};
  const torn=outline(k=>on[k]===1),smooth=outline(k=>soft[k]>=0.5&&held(k));
  return torn/Math.max(1,smooth);
}

/** Mean CIELAB of the pixels `inside` picks, from per-pixel colours `lab` (three numbers a pixel). */
function meanLab(lab:ArrayLike<number>,pixels:number,inside:(i:number)=>boolean):[number,number,number]{
  let n=0,l=0,a=0,b=0;for(let i=0;i<pixels;i++)if(inside(i)){n++;l+=lab[i*3];a+=lab[i*3+1];b+=lab[i*3+2];}
  return n?[l/n,a/n,b/n]:[0,0,0];
}
/** The map without its torn pieces that lie inside a clean, larger part (a new map; the input is not changed). The cut
 *  rules apply only to `pieces`, the parts the value split added (all parts when not given); SAM's own parts are judged
 *  by their whole outline (a copper door in a copper car cuts at 1.16 and stays). `lab` is the map's colours in CIELAB
 *  (part-split.ts labPixels): with it, a piece of its holder's colour must be cut nearly straight. */
export function dropRagged(map:PartMap,lab?:ArrayLike<number>,pieces?:ReadonlySet<number>,knownBoxes?:Box[]):PartMap{
  if(map.count<2)return map;
  const boxes=knownBoxes??boxesOf(map),ratios=boxes.map((box,k)=>outlineRatio(map,k,box)),clean=ratios.map(v=>v<=RAGGED.ratio);
  const cells=map.size*map.size,drop=new Set<number>();
  for(let k=0;k<map.count;k++){
    const large=boxes[k].area>=cells*RAGGED.large&&(!pieces||pieces.has(k));
    if((clean[k]&&!large)||!boxes[k].area)continue;
    const bit=1<<k,both=new Float64Array(map.count);
    for(let i=0;i<map.bits.length;i++){const v=map.bits[i];if(!(v&bit))continue;for(let w=v,j=0;w;j++,w>>>=1)if(w&1)both[j]++;}
    /* The holder: the smallest clean, larger part with the piece (nearly) inside it. */
    let holder=-1;
    for(let j=0;j<map.count;j++)if(j!==k&&clean[j]&&boxes[j].area>boxes[k].area&&both[j]>=boxes[k].area*RAGGED.inside&&(holder<0||boxes[j].area<boxes[holder].area))holder=j;
    if(holder<0)continue;
    if(!clean[k]){drop.add(k);continue;}
    let limit=RAGGED.cut;
    if(lab&&lab.length===cells*3){
      const hold=1<<holder,own=meanLab(lab,cells,i=>(map.bits[i]&bit)!==0),rest=meanLab(lab,cells,i=>(map.bits[i]&hold)!==0&&!(map.bits[i]&bit));
      if(Math.hypot(own[0]-rest[0],own[1]-rest[1],own[2]-rest[2])<RAGGED.sameLook)limit=RAGGED.sameCut;
    }
    if(outlineRatio(map,k,boxes[k],128,holder)>limit)drop.add(k);
  }
  if(!drop.size)return map;
  const keep=[...Array(map.count).keys()].filter(k=>!drop.has(k)),moved=new Int32Array(map.count).fill(-1);
  keep.forEach((k,n)=>{moved[k]=n;});
  const bits=new Uint32Array(map.bits.length);
  for(let i=0;i<bits.length;i++){let out=0;for(let v=map.bits[i],k=0;v;k++,v>>>=1)if(v&1&&moved[k]>=0)out|=1<<moved[k];bits[i]=out>>>0;}
  return {...map,bits,count:keep.length,areas:keep.map(k=>map.areas[k])};
}

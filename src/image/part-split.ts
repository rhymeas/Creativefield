/** Parts split where their value or colour splits (user 2026-12-10: "understand which value differences sections have",
 *  then "a light/dark, value and colour layer in milliseconds"): a car's door came back from SAM with its darker window, a
 *  wheel with its lighter rim, so the lit part bled into its neighbour. SAM groups by shape; a painter groups by value
 *  and colour. Each part (at most a quarter of the picture) is read on the photo guide in CIELAB, lightly blurred:
 *  1. it is parted into flat zones: neighbouring pixels whose colours differ by less than a small step stay together, so
 *     light falling off across one panel stays one zone and a hard edge (a window's frame, a rim) parts it;
 *  2. it splits only when two or more large zones cover most of it (not a pattern or a print) and their colours differ
 *     clearly (a seam between two copper halves is no reason to split);
 *  3. each large zone becomes a part of its own, nested under the part it came from. The pointer then finds the door's
 *     panel and the window as the smallest parts, and the whole door is still one step out (Shift+Tab, the wheel).
 *  Lines are borders too (part-lines.ts): two zones of the same colour stay apart when a seam runs between them.
 *  Runs in the part worker, with a synchronous fallback. Parts stay sorted smallest first (part-map.ts),
 *  at most 24 (the packed picture's three colour channels). */
import type {PartMap} from "./part-map";
import {linePixels,linesAt} from "./part-lines";
import {dropRagged} from "./part-ragged";
import {dropTorn} from "./part-torn";

export const SPLIT={
  /** Parts larger than this share of the picture are the object or the background: never split. */
  maxArea:0.25,
  /** Parts smaller than this share of the picture are left as they are. */
  minArea:0.002,
  /** Neighbouring pixels whose colours differ by less than this (CIELAB ΔE) are one surface. */
  step:4,
  /** The pieces' mean colours must be at least this far apart somewhere (ΔE; 2 is a just visible difference). */
  minGap:15,
  /** A piece kept as a new part holds at least this share of the part, and the kept pieces at least `solid` of their group. */
  minPiece:0.06,solid:0.7,
  /** A new part covers at least this share of the picture: a speck (a door handle a few pixels across) is no part to pick. */
  minPieceOfPicture:0.001,
  /** A new piece that covers (IoU) this much of another part than its own is that part: not added again. */
  same:0.95,
  /** Lines that cut one colour into this many pieces or more are decoration (spokes, a grille): the pieces stay one. */
  decoration:3,
  maxParts:24,
};

/** f(t) of CIELAB on 0..1.1 in 4096 steps: the cube root per pixel was half the split's time. */
const F_STEPS=4096,F_MAX=1.1,F_TABLE=Float32Array.from({length:F_STEPS+1},(_,k)=>{const t=k/F_STEPS*F_MAX;return t>0.008856?Math.cbrt(t):7.787*t+16/116;});
const LINEAR=Float32Array.from({length:256},(_,v)=>{const c=v/255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;});
const fOf=(t:number)=>F_TABLE[Math.min(F_STEPS,Math.max(0,Math.round(t*(F_STEPS/F_MAX))))];

/** CIELAB of each pixel of RGBA bytes (L* 0..100, a*, b*), to about 0.1 ΔE. */
export function labPixels(rgba:ArrayLike<number>,pixels:number):Float32Array{
  const out=new Float32Array(pixels*3);
  for(let i=0;i<pixels;i++){
    const r=LINEAR[rgba[i*4]],g=LINEAR[rgba[i*4+1]],b=LINEAR[rgba[i*4+2]];
    const x=fOf((0.4124*r+0.3576*g+0.1805*b)/0.9505),y=fOf(0.2126*r+0.7152*g+0.0722*b),z=fOf((0.0193*r+0.1192*g+0.9505*b)/1.089);
    out[i*3]=116*y-16;out[i*3+1]=500*(x-y);out[i*3+2]=200*(y-z);
  }
  return out;
}

/** A light blur of the colours (3 x 3 box, in two passes): photo noise and JPEG blocks must not cut a surface into zones. */
function blurLab(lab:Float32Array,size:number):Float32Array{
  const across=new Float32Array(lab.length),out=new Float32Array(lab.length);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const i=(y*size+x)*3,l=x>0?i-3:i,r=x<size-1?i+3:i;
    for(let c=0;c<3;c++)across[i+c]=(lab[l+c]+lab[i+c]+lab[r+c])/3;
  }
  const row=size*3;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const i=(y*size+x)*3,u=y>0?i-row:i,d=y<size-1?i+row:i;
    for(let c=0;c<3;c++)out[i+c]=(across[u+c]+across[i+c]+across[d+c])/3;
  }
  return out;
}

type Box={area:number;x0:number;y0:number;x1:number;y1:number};
/** Every part's size and box, in one pass over the map. */
function boxesOf(map:PartMap):Box[]{
  const {size}=map,boxes=Array.from({length:map.count},()=>({area:0,x0:size,y0:size,x1:-1,y1:-1}));
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    for(let v=map.bits[y*size+x],k=0;v;k++,v>>>=1){
      if(!(v&1))continue;const b=boxes[k];b.area++;if(x<b.x0)b.x0=x;if(x>b.x1)b.x1=x;if(y<b.y0)b.y0=y;if(y>b.y1)b.y1=y;
    }
  }
  return boxes;
}

/** The pieces one part splits into by value, colour and lines (pixel index lists), or none when it is one surface
 *  (shading included) or a pattern. `lab` is the guide's colours (labPixels, lightly blurred); `lines` the picture's line
 *  pixels on the map's grid (part-lines.ts); `zone` is scratch (size * size).
 *  1. Flat zones (Meyer; Soille, "Constrained connectivity for hierarchical image partitioning", 2008): neighbouring
 *     pixels belong together when their colours differ by less than SPLIT.step and neither is on a line. Light falling off
 *     across a panel changes a little from pixel to pixel and stays one zone; a window's frame, a rim's edge or a panel
 *     gap parts it.
 *  2. Zones that touch directly and look alike (mean colours closer than SPLIT.minGap) are one surface again: what keeps
 *     two zones apart is a clear colour difference or a line between them (a copper fender and a copper bumper).
 *  3. Line pixels join the zone beside them, so a part's outline has no gap where the line ran. */
export function valuePieces(map:PartMap,part:number,lab:Float32Array,box=boxesOf(map)[part],zone=new Int32Array(map.size*map.size),lines?:Uint8Array,step=SPLIT.step):Int32Array[]{
  const {size}=map,bit=1<<part,{area,x0,y0,x1,y1}=box;
  const share=area/(size*size);if(!area||share<SPLIT.minArea||share>SPLIT.maxArea)return [];
  const limit=step*step,wall=(i:number)=>lines!==undefined&&lines[i]===1;
  const find=(i:number)=>{let r=i;while(zone[r]!==r)r=zone[r];while(zone[i]!==r){const n=zone[i];zone[i]=r;i=n;}return r;};
  const join=(i:number,j:number)=>{const a=find(i),b=find(j);if(a!==b)zone[a]=b;};
  const near=(i:number,j:number)=>{const a=lab[i*3]-lab[j*3],b=lab[i*3+1]-lab[j*3+1],c=lab[i*3+2]-lab[j*3+2];return a*a+b*b+c*c<limit;};
  const inside=(i:number)=>zone[i]>=0&&!wall(i);
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
    const i=y*size+x;if(!(map.bits[i]&bit)){zone[i]=-1;continue;}zone[i]=i;if(wall(i))continue;
    if(x>x0&&inside(i-1)&&near(i,i-1))join(i,i-1);
    if(y>y0&&inside(i-size)&&near(i,i-size))join(i,i-size);
  }
  /* Each zone gets a compact number (id), its size and mean colour; then zones that touch directly are joined from the
     most alike pair to the least, each time comparing the mean colours of the two groups grown so far, while they are
     closer than SPLIT.minGap. A thin zone between a window and its door (the frame's soft edge) joins one side and cannot
     bridge the two. Typed arrays, not maps: a hover point's part can hold 200 000 pixels. */
  const W=x1-x0+1,H=y1-y0+1,id=new Int32Array(W*H).fill(-1),rootId=new Map<number,number>();
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
    const i=y*size+x;if(!inside(i))continue;const r=find(i);let k=rootId.get(r);if(k===undefined)rootId.set(r,k=rootId.size);id[(y-y0)*W+x-x0]=k;
  }
  const zones=rootId.size,sums=new Float64Array(zones*4);
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
    const k=id[(y-y0)*W+x-x0];if(k<0)continue;const i=y*size+x;
    sums[k*4]++;sums[k*4+1]+=lab[i*3];sums[k*4+2]+=lab[i*3+1];sums[k*4+3]+=lab[i*3+2];
  }
  const apartOf=(s:Float64Array,p:number,t:Float64Array,q:number)=>Math.hypot(s[p*4+1]/s[p*4]-t[q*4+1]/t[q*4],s[p*4+2]/s[p*4]-t[q*4+2]/t[q*4],s[p*4+3]/s[p*4]-t[q*4+3]/t[q*4]);
  const pairs=new Set<number>();
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const a=id[y*W+x];if(a<0)continue;
    if(x>0){const b=id[y*W+x-1];if(b>=0&&b!==a)pairs.add(Math.min(a,b)*zones+Math.max(a,b));}
    if(y>0){const b=id[(y-1)*W+x];if(b>=0&&b!==a)pairs.add(Math.min(a,b)*zones+Math.max(a,b));}
  }
  const group=new Int32Array(zones).map((_,k)=>k),top=(k:number):number=>{let t=k;while(group[t]!==t)t=group[t];while(group[k]!==t){const n=group[k];group[k]=t;k=n;}return t;};
  const grown=sums.slice(),ordered:{p:number;q:number;d:number}[]=[];
  for(const key of pairs){const p=Math.floor(key/zones),q=key%zones,d=apartOf(sums,p,sums,q);if(d<SPLIT.minGap)ordered.push({p,q,d});}
  ordered.sort((e,f)=>e.d-f.d);
  for(const {p,q} of ordered){
    const tp=top(p),tq=top(q);if(tp===tq||apartOf(grown,tp,grown,tq)>=SPLIT.minGap)continue;
    group[tp]=tq;for(let c=0;c<4;c++)grown[tq*4+c]+=grown[tp*4+c];
  }
  /* Each pixel's group; line pixels join a group beside them (two passes: a line up to two pixels wide). */
  const label=new Int32Array(W*H).fill(-1);
  for(let n=0;n<W*H;n++)if(id[n]>=0)label[n]=top(id[n]);
  for(let pass=0;pass<2;pass++)for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const n=y*W+x;if(label[n]>=0||zone[(y+y0)*size+x+x0]<0)continue;
    if(x>0&&label[n-1]>=0)label[n]=label[n-1];else if(x<W-1&&label[n+1]>=0)label[n]=label[n+1];
    else if(y>0&&label[n-W]>=0)label[n]=label[n-W];else if(y<H-1&&label[n+W]>=0)label[n]=label[n+W];
  }
  const count=new Map<number,number>();
  for(let n=0;n<W*H;n++){const r=label[n];if(r>=0)count.set(r,(count.get(r)??0)+1);}
  const big=[...count].filter(([,n])=>n>=area*SPLIT.minPiece);
  if(big.length<2||big.reduce((n,[,c])=>n+c,0)<area*SPLIT.solid)return [];
  /* A line between two surfaces of one colour is a seam (a front and a rear door); lines that cut one colour into three
     or more pieces are decoration (a rim's spokes, a grille), and the pieces are one surface again. */
  const colour=new Float64Array(big.length*4);big.forEach(([r],k)=>{for(let c=0;c<4;c++)colour[k*4+c]=grown[r*4+c];});
  const family=big.map((_,k)=>k);
  for(let p=0;p<big.length;p++)for(let q=p+1;q<big.length;q++)if(apartOf(colour,p,colour,q)<SPLIT.minGap){const fq=family[q],fp=family[p];for(let k=0;k<family.length;k++)if(family[k]===fq)family[k]=fp;}
  const members=new Map<number,number>();for(const f of family)members.set(f,(members.get(f)??0)+1);
  const owner=big.map((_,k)=>(members.get(family[k])??0)>=SPLIT.decoration?family[k]:k);
  const pieces=new Map<number,number>();big.forEach(([,n],k)=>pieces.set(owner[k],(pieces.get(owner[k])??0)+n));
  if(pieces.size<2)return [];
  const slot=new Map([...pieces.keys()].map((o,k)=>[o,k])),index=new Map(big.map(([r],k)=>[r,slot.get(owner[k])!]));
  const sizes=[...pieces.values()],lists=sizes.map(n=>new Int32Array(n)),filled=sizes.map(()=>0);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const r=label[y*W+x],k=r>=0?index.get(r):undefined;if(k!==undefined)lists[k][filled[k]++]=(y+y0)*size+x+x0;}
  return lists.filter((_,k)=>sizes[k]>=size*size*SPLIT.minPieceOfPicture);
}

/* What only depends on the picture (its blurred colours, its lines) is worked out once per guide: hover asks about many
   points of one picture, and each answer is a new map on the same cached guide (part-map.ts guideFromUrl). */
const looks=new WeakMap<object,Map<string,Float32Array|Uint8Array>>();
function onceFor<T extends Float32Array|Uint8Array>(owner:ArrayLike<number>,key:string,make:()=>T):T{
  if(typeof owner!=="object"||owner===null)return make();
  let made=looks.get(owner);if(!made)looks.set(owner,made=new Map());
  let value=made.get(key) as T|undefined;if(!value)made.set(key,value=make());
  return value;
}
/** The map with every part that splits by value, colour or lines given its pieces as parts of their own (a new map; the
 *  input is not changed), and without torn pieces that lie inside a clean part (part-ragged.ts). Needs the map's photo
 *  guide to split; `detail` is the same picture at more pixels (a 1024 guide for a 512 map), where thin lines are found. */
export function splitByValue(map:PartMap,detail?:{rgba:ArrayLike<number>;size:number}):PartMap{
  const {size,guide}=map,{split,pieces}=splitOnly(map,detail);
  return dropTorn(dropRagged(split,guide&&guide.length===size*size*4?labOf(guide,size):undefined,pieces));
}
/** The guide's colours in CIELAB, lightly blurred: worked out once per guide. */
const labOf=(guide:ArrayLike<number>,size:number)=>onceFor(guide,`lab${size}`,()=>blurLab(labPixels(guide,size*size),size));
function linesFor(guide:ArrayLike<number>,size:number,detail?:{rgba:ArrayLike<number>;size:number}){
  const fine=detail&&detail.size>=size&&detail.rgba.length===detail.size*detail.size*4?detail:{rgba:guide,size};
  return onceFor(fine.rgba,`lines${fine.size}>${size}`,()=>linesAt(linePixels(fine.rgba,fine.size),fine.size,size));
}

/** Compute just the image-dependent work while SAM builds the grid. The
 * same weak caches serve splitByValue regardless of which finishes first. */
export function prepareSplit(guide:Uint8ClampedArray,size:number,detail?:{rgba:Uint8ClampedArray;size:number}){
  labOf(guide,size);
  linesFor(guide,size,detail);
}

/** The split map and which of its parts are the added pieces. */
function splitOnly(map:PartMap,detail?:{rgba:ArrayLike<number>;size:number}):{split:PartMap;pieces:Set<number>}{
  const {size,guide}=map,none={split:map,pieces:new Set<number>()};if(!guide||guide.length!==size*size*4||!map.count)return none;
  const lab=labOf(guide,size),boxes=boxesOf(map),zone=new Int32Array(size*size);
  const lines=linesFor(guide,size,detail);
  const added:{piece:Int32Array;mask:Uint8Array}[]=[];
  /* A piece already there as another part, or as a piece of another part, is not added twice. */
  const known=(piece:Int32Array,own:number)=>{
    for(let j=0;j<map.count;j++){
      if(j===own)continue;const bit=1<<j;let both=0;for(const i of piece)if(map.bits[i]&bit)both++;
      if(both/(piece.length+boxes[j].area-both)>=SPLIT.same)return true;
    }
    return added.some(o=>{let both=0;for(const i of piece)both+=o.mask[i];return both/(piece.length+o.piece.length-both)>=SPLIT.same;});
  };
  for(let k=0;k<map.count&&map.count+added.length<SPLIT.maxParts;k++){
    for(const piece of valuePieces(map,k,lab,boxes[k],zone,lines)){
      if(map.count+added.length>=SPLIT.maxParts)break;
      if(known(piece,k))continue;
      const mask=new Uint8Array(size*size);for(const i of piece)mask[i]=1;added.push({piece,mask});
    }
  }
  if(!added.length)return none;
  /* Old and new parts sorted smallest first; old bits move to their new places, new pieces set theirs. */
  const order=[...boxes.map((b,k)=>({area:b.area,old:k,piece:undefined as Int32Array|undefined})),...added.map(a=>({area:a.piece.length,old:-1,piece:a.piece}))].sort((p,q)=>p.area-q.area);
  const moved=new Int32Array(map.count);order.forEach((o,k)=>{if(o.old>=0)moved[o.old]=k;});
  const bits=new Uint32Array(size*size);
  for(let i=0;i<bits.length;i++){let out=0;for(let v=map.bits[i],k=0;v;k++,v>>>=1)if(v&1)out|=1<<moved[k];bits[i]=out>>>0;}
  order.forEach((o,k)=>{if(!o.piece)return;const bit=1<<k;for(const i of o.piece)bits[i]=(bits[i]|bit)>>>0;});
  return {split:{...map,bits,count:order.length,areas:order.map(o=>o.area/(size*size))},pieces:new Set(order.flatMap((o,k)=>o.piece?[k]:[]))};
}

/** Compare a point mask with the whole surface on both sides of its boundary.
 * A small overlap with a much larger neighbouring colour zone is a spill.
 * Keep ambiguous divisions and never trim the zone under the pointer. */
const bodyZones=new WeakMap<Uint8ClampedArray,Int32Array[]>();
export function trimPhotoSpill(map:PartMap,u:number,v:number):PartMap{
  const {guide,size,photo}=map;
  if(!guide||!photo||!photo.channels.includes(-1))return map;
  let zones=bodyZones.get(guide);
  if(!zones){
    const {width,height,labels}=photo.source;
    const body=new Uint32Array(size*size);
    for(let y=0;y<size;y++){
      const row=Math.floor((y+.5)*height/size)*width;
      for(let x=0;x<size;x++)if(labels[row+Math.floor((x+.5)*width/size)]===1)body[y*size+x]=1;
    }
    const lines=onceFor(guide,`lines${size}>${size}`,()=>linesAt(linePixels(guide,size),size,size));
    // Blurring can bridge a narrow rim between a backrest and an arm.
    // Use unblurred neighbours within one just-visible colour step (2 ΔE).
    zones=valuePieces({size,bits:body,count:1,areas:[1]},0,labPixels(guide,size*size),undefined,undefined,lines,2);
    bodyZones.set(guide,zones);
  }
  if(!zones.length)return map;
  const hit=Math.floor(v*size)*size+Math.floor(u*size);
  const bits=map.bits.slice(),areas=map.areas.slice();
  photo.channels.forEach((channel,k)=>{
    if(channel!==-1)return;
    const bit=1<<k,area=areas[k]*size*size;
    let lost=0;
    const spills=zones.filter(zone=>{
      if(zone.includes(hit))return false;
      let overlap=0;
      for(const i of zone)if(bits[i]&bit)overlap++;
      if(!overlap||overlap>zone.length*.25)return false;
      lost+=overlap;
      return true;
    });
    if(!lost||lost>area*.2)return;
    for(const zone of spills)for(const i of zone)bits[i]&=~bit;
    areas[k]=(area-lost)/(size*size);
  });
  return {...map,bits,areas};
}

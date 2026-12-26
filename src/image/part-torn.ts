/** Levels torn by light and shade go (user 2026-12-14, a glossy green chair: "selection is wobbly again even tho there are
 *  clean and clear lines and borders"). On shiny plastic SAM's middle level is often the object minus its highlights and
 *  shaded patches: most of the chair, with scattered bays where the light falls. Its outer outline is the chair's own, so
 *  the ragged test (part-ragged.ts, 1.10-1.18 against 1.4) keeps it, and it looks lighter than what it leaves out, so the
 *  level choice took it for a part. What tells it apart is what it leaves of the part that holds it: a real section (a
 *  leg, the back shell, a seat) leaves one or two pieces, a tear by light leaves three or more scattered ones (measured on
 *  the chair: tears left 3-4 pieces of at least 1 % of their holder, every leg and shell 1-2). A level that covers at
 *  least `share` of its holder and leaves `pieces` or more such pieces is dropped; smaller levels inside it are then
 *  judged against the next holder that stays. Runs where the map gets its guide (part-split.ts), in a few milliseconds. */
import {keepParts,type PartMap} from "./part-map";

export const TORN={share:0.4,pieces:3,minPiece:0.01,grid:256,inside:0.9};

/** Each part sampled on a grid of at most TORN.grid pixels a side. */
function sampled(map:PartMap,grid:number):Uint32Array{
  const step=map.size/grid,out=new Uint32Array(grid*grid);
  for(let y=0;y<grid;y++)for(let x=0;x<grid;x++)out[y*grid+x]=map.bits[Math.floor(y*step)*map.size+Math.floor(x*step)];
  return out;
}

/** The connected pieces (4-neighbour) of `on`, as their pixel counts. */
function pieceSizes(on:Uint8Array,grid:number):number[]{
  const seen=new Uint8Array(on.length),stack:number[]=[],sizes:number[]=[];
  for(let start=0;start<on.length;start++){
    if(!on[start]||seen[start])continue;
    let count=0;stack.push(start);seen[start]=1;
    while(stack.length){
      const i=stack.pop()!,x=i%grid;count++;
      if(x>0&&on[i-1]&&!seen[i-1]){seen[i-1]=1;stack.push(i-1);}
      if(x<grid-1&&on[i+1]&&!seen[i+1]){seen[i+1]=1;stack.push(i+1);}
      if(i>=grid&&on[i-grid]&&!seen[i-grid]){seen[i-grid]=1;stack.push(i-grid);}
      if(i<on.length-grid&&on[i+grid]&&!seen[i+grid]){seen[i+grid]=1;stack.push(i+grid);}
    }
    sizes.push(count);
  }
  return sizes;
}

/** Whether part `k` is torn inside `holder`: it covers at least TORN.share of it and leaves TORN.pieces or more pieces. */
export function tornIn(bits:Uint32Array,grid:number,k:number,holder:number):boolean{
  const own=1<<k,hold=1<<holder,rest=new Uint8Array(grid*grid);let held=0,mine=0;
  for(let i=0;i<bits.length;i++){if(!(bits[i]&hold))continue;held++;if(bits[i]&own)mine++;else rest[i]=1;}
  if(!held||mine<held*TORN.share)return false;
  return pieceSizes(rest,grid).filter(size=>size>=Math.max(4,held*TORN.minPiece)).length>=TORN.pieces;
}

/** The map without levels torn by light and shade (a new map; the input is not changed). */
export function dropTorn(map:PartMap):PartMap{
  if(map.count<2)return map;
  const grid=Math.min(map.size,TORN.grid),bits=sampled(map,grid),area=new Float64Array(map.count),both=new Float64Array(map.count*map.count);
  for(const v of bits){for(let a=v,j=0;a;j++,a>>>=1){if(!(a&1))continue;area[j]++;for(let b=v,k=0;b;k++,b>>>=1)if(b&1)both[j*map.count+k]++;}}
  const drop=new Set<number>();
  /* Largest first: a level's holder is the smallest larger level that stays and holds it nearly whole. */
  const order=[...Array(map.count).keys()].sort((p,q)=>area[q]-area[p]);
  for(const k of order){
    if(!area[k])continue;
    let holder=-1;
    for(const j of order)if(j!==k&&!drop.has(j)&&area[j]>area[k]&&both[k*map.count+j]>=area[k]*TORN.inside&&(holder<0||area[j]<area[holder]))holder=j;
    if(holder>=0&&tornIn(bits,grid,k,holder))drop.add(k);
  }
  if(!drop.size)return map;
  return keepParts(map,[...Array(map.count).keys()].filter(k=>!drop.has(k)));
}

/** A backdrop is also seen through gaps in the object: under a chair's arms, between its legs. The part finder lights
 *  only the backdrop it reached, so a model told to change "the background" changes the gaps too, and the paste back
 *  through the lit part cut them out again (user 2026-12-11: "background continues behind the arms of the chair but
 *  getting left out"). These helpers find those gaps in the model's answer, without a new part read. */

/** The share of a mask's picture edge it covers (0..1): a backdrop runs along most of it, a thing almost never. */
export function edgeShare(mask:ArrayLike<number>,width:number,height:number):number{
  let on=0;
  for(let x=0;x<width;x++){if(mask[x])on++;if(mask[(height-1)*width+x])on++;}
  for(let y=0;y<height;y++){if(mask[y*width])on++;if(mask[y*width+width-1])on++;}
  return on/(2*(width+height));
}

/** Whether a lit part is the surroundings that objects stand in front of (a backdrop, a wall, the sky): it covers at
 *  least 30 % of the picture's edge and 15 % of the picture. A wall behind a woman and her bicycle covered 38 % of the
 *  edge (no floor, no window side) and showed through an olive tree's leaves (2026-12-11); things almost never do. */
export function isSurroundings(mask:ArrayLike<number>,width:number,height:number):boolean{
  if(edgeShare(mask,width,height)<0.3)return false;
  let on=0;for(let i=0;i<width*height;i++)if(mask[i])on++;
  return on>=0.15*width*height;
}

/** The backdrop mask with the gaps added: pixels outside it that looked like the old backdrop in the picture, look like
 *  the new backdrop in the model's answer, and really changed, in patches of at least `minArea` pixels (no specks).
 *  A white shirt on a white backdrop stays out: the model leaves it white, so it never looks like the new backdrop. */
export function backdropHoles(generated:ArrayLike<number>,original:ArrayLike<number>,mask:ArrayLike<number>,width:number,height:number,minArea=Math.max(64,Math.round(width*height*0.0002))):Uint8Array{
  const total=width*height,out=Uint8Array.from(mask,v=>v?1:0);
  const stats=(pixels:ArrayLike<number>)=>{
    const sum=[0,0,0],sq=[0,0,0];let n=0;
    for(let i=0;i<total;i++){if(!out[i])continue;n++;for(let c=0;c<3;c++){const v=pixels[i*4+c];sum[c]+=v;sq[c]+=v*v;}}
    const mean=sum.map(s=>s/Math.max(1,n)),std=sq.map((s,c)=>Math.sqrt(Math.max(0,s/Math.max(1,n)-mean[c]*mean[c])));
    return {mean,std,n};
  };
  const was=stats(original),now=stats(generated);
  if(!was.n)return out;
  /* The model left the backdrop as it was: there is no new backdrop to find in the gaps. */
  if(Math.max(...[0,1,2].map(c=>Math.abs(now.mean[c]-was.mean[c])))<14)return out;
  const near=(pixels:ArrayLike<number>,i:number,s:{mean:number[];std:number[]},floor:number)=>[0,1,2].every(c=>Math.abs(pixels[i*4+c]-s.mean[c])<=Math.max(floor,2.5*s.std[c]));
  const candidate=new Uint8Array(total);
  for(let i=0;i<total;i++){
    if(out[i])continue;
    const p=i*4,change=Math.max(Math.abs(generated[p]-original[p]),Math.abs(generated[p+1]-original[p+1]),Math.abs(generated[p+2]-original[p+2]));
    if(change>=14&&near(original,i,was,14)&&near(generated,i,now,18))candidate[i]=1;
  }
  /* Keep whole patches only: one flood fill per patch, four neighbours. */
  const seen=new Uint8Array(total),stack:number[]=[],patch:number[]=[];
  for(let start=0;start<total;start++){
    if(!candidate[start]||seen[start])continue;
    patch.length=0;stack.push(start);seen[start]=1;
    while(stack.length){
      const i=stack.pop()!,x=i%width;patch.push(i);
      for(const j of [x>0?i-1:-1,x<width-1?i+1:-1,i-width,i+width])if(j>=0&&j<total&&candidate[j]&&!seen[j]){seen[j]=1;stack.push(j);}
    }
    if(patch.length>=minArea)for(const i of patch)out[i]=1;
  }
  return out;
}

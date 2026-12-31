/** The lines of a picture as borders (user 2026-12-10: "maybe it does not understand lines yet, that lines can be borders
 *  too"). A panel gap, a seam, a window's rubber or a trim strip is a thin line darker or lighter than both its sides;
 *  two parts of the same colour (a copper fender and a copper bumper) are told apart only by it. Lines are found on
 *  the picture at full detail (a 1024 guide: a car's door gap is one or two pixels wide there and nearly gone at 512),
 *  then laid on the part map's grid: a map pixel is a line where any picture pixel under it is.
 *  A pixel is on a line when, across it in one of four directions at a distance of one to three pixels, both sides are
 *  at least LINES.contrast lighter (a dark seam) or darker (a bright trim) than it: a ridge test, not an edge test, so the
 *  border between two flat areas is no line (the value layer parts those). Short pieces (photo noise, texture) are
 *  dropped: a line runs at least LINES.minLength of the picture's side. */

export const LINES={
  /** Both sides of a line differ from it by at least this lightness (L*, 0..100). */
  contrast:8,
  /** Line widths looked for, in pixels of the detailed picture. */
  reach:3,
  /** A line runs at least this share of the picture's side (its box's longer side): shorter pieces are noise or texture. */
  minLength:0.03,
};

/** Lightness (L*, 0..100) of RGBA bytes. */
function lightness(rgba:ArrayLike<number>,pixels:number):Float32Array{
  const lin=new Float32Array(256);for(let v=0;v<256;v++){const c=v/255;lin[v]=c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;}
  const out=new Float32Array(pixels);
  for(let i=0;i<pixels;i++){
    const y=0.2126*lin[rgba[i*4]]+0.7152*lin[rgba[i*4+1]]+0.0722*lin[rgba[i*4+2]];
    out[i]=y>0.008856?116*Math.cbrt(y)-16:903.3*y;
  }
  return out;
}

/** Line pixels (1) of a square RGBA picture `size` x `size`. */
export function linePixels(rgba:ArrayLike<number>,size:number):Uint8Array{
  const l=lightness(rgba,size*size),on=new Uint8Array(size*size),r=LINES.reach,c=LINES.contrast;
  // Same four axes at every radius. A single flat scan avoids unpacking
  // direction tuples twelve million times per 1024 guide.
  const offsets=new Int32Array(4*r);
  for(let d=1;d<=r;d++)offsets.set([d,size*d,(size+1)*d,(1-size)*d],4*(d-1));
  for(let y=r;y<size-r;y++)for(let x=r;x<size-r;x++){
    const i=y*size+x,v=l[i];
    for(let k=0;k<offsets.length;k++){
      const step=offsets[k],a=l[i-step]-v;
      if((a>=c&&l[i+step]-v>=c)||(a<=-c&&v-l[i+step]>=c)){on[i]=1;break;}
    }
  }
  /* Keep only pieces long enough to be lines (8-connected). */
  const seen=new Uint8Array(size*size),piece=new Int32Array(size*size),min=LINES.minLength*size;
  for(let start=0;start<on.length;start++){
    if(!on[start]||seen[start])continue;
    let x0=size,x1=-1,y0=size,y1=-1,length=1;seen[start]=1;piece[0]=start;
    for(let head=0;head<length;head++){
      const i=piece[head],x=i%size,y=(i-x)/size;
      if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=size||ny>=size)continue;
        const n=ny*size+nx;if(on[n]&&!seen[n]){seen[n]=1;piece[length++]=n;}
      }
    }
    if(Math.max(x1-x0,y1-y0)+1<min)for(let k=0;k<length;k++)on[piece[k]]=0;
  }
  return on;
}

/** Line pixels at another (smaller or equal) size: a pixel is a line where any pixel under it is; then each line grows
 *  by one pixel, so a seam with one-pixel gaps (a door gap seen at 512) still closes off what lies on either side. */
export function linesAt(lines:Uint8Array,from:number,to:number):Uint8Array{
  const thin=from===to?lines:new Uint8Array(to*to),scale=to/from;
  if(from!==to)for(let y=0;y<from;y++)for(let x=0;x<from;x++)if(lines[y*from+x])thin[Math.min(to-1,Math.floor(y*scale))*to+Math.min(to-1,Math.floor(x*scale))]=1;
  const out=new Uint8Array(to*to);
  for(let y=0;y<to;y++)for(let x=0;x<to;x++){
    if(!thin[y*to+x])continue;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const nx=x+dx,ny=y+dy;if(nx>=0&&ny>=0&&nx<to&&ny<to)out[ny*to+nx]=1;}
  }
  return out;
}

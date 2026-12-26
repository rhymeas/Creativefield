import type {PartMap} from "./part-map";
import type {PhotoParts} from "./part-photo";

/** Transient data, never persisted as a SAM grid. Channels refer to the label image:
 * 1 is the whole subject, >=2 a branch, 0 the surroundings, -1 a SAM detail on the body. */
export type PhotoLayers={source:PhotoParts;channels:number[];native:boolean;opening?:number};

export function labelAt(source:PhotoParts,u:number,v:number):number{
  return source.labels[Math.floor(v*source.height)*source.width+Math.floor(u*source.width)];
}

/** An exact miss stays a miss. The ordinary thin-part neighbourhood search would cross an opening. */
export function photoWord(map:PartMap,u:number,v:number):number{
  const {source,channels,native,opening}=map.photo!;
  if(opening)return source.openings?.[Math.floor(v*source.height)*source.width+Math.floor(u*source.width)]===opening?1:0;
  const label=labelAt(source,u,v);
  const coarse=native?0:map.bits[Math.floor(v*map.size)*map.size+Math.floor(u*map.size)];
  let word=0;
  for(let i=0;i<channels.length;i++){
    const c=channels[i];
    if(c>0 ? (c===1?label!==0:label===c) : (coarse&(1<<i)) && (c===0?label===0:label===1))word|=1<<i;
  }
  return word;
}

/** Existing consumers use a square grid for bounding boxes and level ordering.
 * Retain the original alpha and label images for all hits and rendered masks. */
export function photoMap(source:PhotoParts):PartMap{
  const counts=Array<number>(source.count+2).fill(0);
  for(const label of source.labels)counts[label]++;
  counts[1]=source.labels.length-counts[0];
  const channels=Array.from({length:source.count},(_,i)=>i+2).sort((a,b)=>counts[a]-counts[b]);
  channels.push(1);
  const words=counts.map((_,label)=>label===0?0:(1<<source.count)|(label===1?0:1<<channels.indexOf(label)));
  const size=512,bits=new Uint32Array(size*size);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)
    bits[y*size+x]=words[labelAt(source,(x+.5)/size,(y+.5)/size)];
  return {size,bits,count:channels.length,areas:channels.map(c=>counts[c]/source.labels.length),photo:{source,channels,native:true}};
}

/** A wall visible through an opening is one connected region. Offer it only
 * for a direct background hit, never as part of the subject or its Whole. */
export function openingAt(source:PhotoParts,u:number,v:number):PartMap|undefined{
  const {openings,width,height}=source;
  const opening=openings?.[Math.floor(v*height)*width+Math.floor(u*width)];
  if(!openings||!opening)return;
  const size=512,bits=new Uint32Array(size*size);
  let area=0;
  for(let y=0;y<size;y++){
    const row=Math.floor((y+.5)*height/size)*width;
    for(let x=0;x<size;x++){
      if(openings[row+Math.floor((x+.5)*width/size)]!==opening)continue;
      bits[y*size+x]=1;
      area++;
    }
  }
  if(area)return {size,bits,count:1,areas:[area/bits.length],photo:{source,channels:[0],native:true,opening}};
}

/** A point request can supply e.g. a seat or a background patch. Do not let a
 * smoothed detail spill into a branch or a wall opening. Recognize Whole by IoU. */
export function constrainPoint(map:PartMap,source:PhotoParts,u:number,v:number):PartMap{
  const foreground=labelAt(source,u,v)!==0;
  const channels=Array<number>(map.count).fill(foreground?-1:0);
  if(foreground && map.count){
    const last=map.count-1,bit=1<<last;
    let both=0,either=0;
    for(let y=0;y<map.size;y++)for(let x=0;x<map.size;x++){
      const subject=labelAt(source,(x+.5)/map.size,(y+.5)/map.size)!==0;
      const on=(map.bits[y*map.size+x]&bit)!==0;
      if(subject&&on)both++;
      if(subject||on)either++;
    }
    if(both>either*.85)channels[last]=1;
  }
  // Clip after interpolation in picture space. Subtracting the subject
  // from this low-resolution grid first can erase a narrow wall opening.
  return {...map,photo:{source,channels,native:false}};
}

export function applyPhotoAlpha(map:PartMap,part:number,width:number,height:number,rgba:Uint8ClampedArray):number{
  const {source,channels,opening}=map.photo!,channel=channels[part];
  const {alpha,labels}=source;
  let area=0;
  for(let y=0;y<height;y++){
    const row=Math.floor((y+.5)*source.height/height)*source.width;
    for(let x=0;x<width;x++){
      const p=row+Math.floor((x+.5)*source.width/width),j=(y*width+x)*4;
      let value=alpha[p];
      if(opening)value=source.openings?.[p]===opening?255-value:0;
      else if(channel===0)value=Math.min(rgba[j+3],255-value);
      else if(channel===-1)value=labels[p]>1?0:Math.min(rgba[j+3],value);
      else if(channel>1 && labels[p]!==channel){
        // Fractional coverage immediately outside the branch belongs to its edge.
        if(labels[p] || !value || (labels[p-1]!==channel && labels[p+1]!==channel &&
          labels[p-source.width]!==channel && labels[p+source.width]!==channel))value=0;
      }
      rgba[j+3]=value;
      if(value>=128)area++;
    }
  }
  return area;
}

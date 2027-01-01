import type {PartMap} from "./part-map";
import type {PhotoParts} from "./part-photo";

/** Transient data, never persisted as a SAM grid. Channels refer to the label image:
 * 1 is the whole subject, >=2 a branch, 0 the surroundings, -1 a SAM detail on the body. */
export type PhotoLayers={source:PhotoParts;channels:number[];native:boolean;opening?:number};

export function labelAt(source:PhotoParts,u:number,v:number):number{
  return source.labels[Math.floor(v*source.height)*source.width+Math.floor(u*source.width)];
}

/** Only the body or an unmeasured surround can benefit from a later point prediction. */
export function hasMeasuredPart(source:PhotoParts,u:number,v:number):boolean{
  const label=labelAt(source,u,v);
  return label>1||(label===0&&!!source.backdrop);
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
    if(c<=0&&!native&&!(coarse&(1<<i)))continue;
    if(c===1?label!==0:c===-1?label===1:label===c)word|=1<<i;
  }
  return word;
}

/** Existing consumers use a square grid for bounding boxes and level ordering.
 * Retain the original alpha and label images for all hits and rendered masks. */
export function photoMap(source:PhotoParts):PartMap{
  const counts=Array<number>(source.count+2).fill(0);
  const labels=source.labels;
  for(let i=0;i<labels.length;i++)counts[labels[i]]++;
  counts[1]=source.labels.length-counts[0];
  const channels=Array.from({length:source.count},(_,i)=>i+2).sort((a,b)=>counts[a]-counts[b]);
  channels.push(1);
  // The entire surround is a single hit, even between disconnected rails.
  // Its native alpha is the exact complement of Whole at every pixel.
  if(source.backdrop)channels.push(0);
  const background=source.backdrop?1<<(channels.length-1):0;
  const words=counts.map((_,label)=>label===0?background:(1<<source.count)|(label===1?0:1<<channels.indexOf(label)));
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

function subjectAlpha(source:PhotoParts,channel:number,p:number){
  const {alpha,labels}=source;
  const value=alpha[p];
  if(channel===0)return 255-value;
  if(channel===1||labels[p]===channel)return value;
  // Fractional coverage immediately outside the branch belongs to its edge.
  if(labels[p]||!value)return 0;
  return labels[p-1]===channel||labels[p+1]===channel||
    labels[p-source.width]===channel||labels[p+source.width]===channel?value:0;
}

/** Native maps already hold each pixel's final label and edge coverage.
 * Only the part actually painted or edited needs an expanded RGBA buffer. */
export function nativePhotoMask(map:PartMap,part:number,width:number,height:number){
  const photo=map.photo;
  if(!photo?.native||photo.opening||width!==photo.source.width||height!==photo.source.height)return;
  const {source,channels}=photo,channel=channels[part];
  let rgba:Uint8ClampedArray|undefined;
  return {
    area:Math.round(map.areas[part]*source.labels.length),
    coverageAt:(p:number)=>rgba?rgba[4*p+3]:subjectAlpha(source,channel,p),
    get rgba(){
      if(!rgba){
        rgba=new Uint8ClampedArray(width*height*4).fill(255);
        applyPhotoAlpha(map,part,width,height,rgba);
      }
      return rgba;
    },
  };
}

export function applyPhotoAlpha(map:PartMap,part:number,width:number,height:number,rgba:Uint8ClampedArray):number{
  const {source,channels,opening}=map.photo!,channel=channels[part];
  const {alpha,labels}=source;
  let area=0;
  for(let y=0;y<height;y++){
    const row=Math.floor((y+.5)*source.height/height)*source.width;
    for(let x=0;x<width;x++){
      const p=row+Math.floor((x+.5)*source.width/width),j=(y*width+x)*4;
      let value:number;
      if(opening)value=source.openings?.[p]===opening?255-alpha[p]:0;
      else if(channel===-1)value=labels[p]>1?0:Math.min(rgba[j+3],alpha[p]);
      else if(channel===0&&!map.photo!.native)value=Math.min(rgba[j+3],255-alpha[p]);
      else value=subjectAlpha(source,channel,p);
      rgba[j+3]=value;
      if(value>=128)area++;
    }
  }
  return area;
}

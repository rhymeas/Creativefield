import {useState} from "react";
import {Meta} from "../ds";

/** A result picture in a feed: the small copy, else the full file, else a plain line. Never the browser's broken picture. */
export function FeedImage({src,full,alt}:{src:string;full:string;alt:string}){
  const [shown,setShown]=useState(src),[broken,setBroken]=useState(false);
  if(broken)return <Meta>Picture unavailable</Meta>;
  return <img draggable={false} loading="lazy" decoding="async" src={shown} data-preview-src={full} alt={alt} onError={()=>{if(shown!==full)setShown(full);else setBroken(true);}}/>;
}
/** For the design system it is a picture: hover actions, full view (which shows `full`, not the small copy), drag. */
FeedImage.mediaTag="img";

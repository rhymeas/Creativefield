/** A picture's size in pixels, read once from its asset record (the board knows only its size on the canvas). Used to
 *  offer only the upscale sizes that really enlarge it. Undefined until known. */
import {useEffect,useState} from "react";
import {workspacePath,type Asset,type Call} from "../api";
import {BoundedCache} from "../../bounded-cache";

type Size={width:number;height:number};
const known=new BoundedCache<string,Size>(1024);
export function usePixelSize(call:Call,workspaceId:string,assetId:string|undefined):Size|undefined{
  const [size,setSize]=useState<Size|undefined>(()=>assetId?known.get(assetId):undefined);
  useEffect(()=>{
    if(!assetId){setSize(undefined);return;}
    const had=known.get(assetId);setSize(had);if(had)return;
    let alive=true;
    void call<Asset>(workspacePath(workspaceId,`assets/${encodeURIComponent(assetId)}`)).then(asset=>{
      const width=Number(asset.metadata?.width),height=Number(asset.metadata?.height);
      if(!(width>0&&height>0))return;
      known.set(assetId,{width,height});if(alive)setSize({width,height});
    }).catch(()=>undefined);
    return()=>{alive=false;};
  },[call,workspaceId,assetId]);
  return size;
}

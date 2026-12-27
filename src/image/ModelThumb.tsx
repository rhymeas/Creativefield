import {lazy,Suspense,useEffect,useRef,useState,type KeyboardEvent,type MouseEvent} from "react";
import {Meta,OrbitLoader,useNearScreen} from "../ds";
import {ModelUnavailable} from "./ModelUnavailable";
import {DEFAULT_THUMB_CAMERA,getGlbSnapshot,peekGlbSnapshot,prefetchGlb} from "./glb-snapshot";

const LiveOrbit=lazy(()=>import("./OrbitPreview").then(m=>({default:m.OrbitPreview})));

/** Lightweight zero-WebGL-context 3D thumbnail at rest with seamless live orbit rotation on hover. */
export function ModelThumb({url,alt,onOpen,interactive=true}:{url:string;alt?:string;onOpen?:()=>void;interactive?:boolean}){
  const box=useRef<HTMLDivElement>(null);
  const draggingRef=useRef(false);
  const near=useNearScreen(box);
  const [hovered,setHovered]=useState(false),[attempt,setAttempt]=useState(0);
  const [snapUrl,setSnapUrl]=useState<string|undefined>(()=>peekGlbSnapshot(url));
  const [status,setStatus]=useState<"loading"|"ready"|"failed">(()=>peekGlbSnapshot(url)?"ready":"loading");

  useEffect(()=>{
    setHovered(false);
    draggingRef.current=false;
  },[url,interactive]);

  useEffect(()=>{
    const instant=peekGlbSnapshot(url);
    if(instant){setSnapUrl(instant);setStatus("ready");return;}
    if(!near){setStatus("loading");return;}
    let cancelled=false;
    setStatus("loading");
    void getGlbSnapshot(url).then(
      nextUrl=>{if(!cancelled){setSnapUrl(nextUrl);setStatus("ready");}},
      ()=>{if(!cancelled)setStatus("failed");},
    );
    return()=>{cancelled=true;};
  },[url,near,attempt]);

  const open=(event:MouseEvent|KeyboardEvent)=>{
    if(!onOpen)return;
    event.stopPropagation();
    onOpen();
  };

  const handleDragState=(dragging:boolean)=>{
    draggingRef.current=dragging;
    if(!dragging&&!box.current?.matches(":hover"))setHovered(false);
  };

  if(status==="failed"&&interactive)return <div ref={box} className="ds-orbit-stage" data-thumb="true"><ModelUnavailable url={url} onRetry={()=>{setStatus("loading");setAttempt(n=>n+1);}}/></div>;

  const staticThumb=snapUrl?<img className="ds-orbit-preview" data-model-thumb="true" data-ready="true" src={snapUrl} alt={alt??"3D model preview"} decoding="async" draggable={false}/>:null;

  return (
    <div
      ref={box}
      className="ds-orbit-stage"
      data-thumb="true"
      role={onOpen?"button":undefined}
      tabIndex={onOpen?0:undefined}
      aria-label={onOpen?`Open ${alt??"3D model"} in 3D viewer`:undefined}
      onPointerEnter={()=>{
        prefetchGlb(url);
        if(interactive)setHovered(true);
      }}
      onPointerLeave={()=>{
        if(!draggingRef.current)setHovered(false);
      }}
      onClick={onOpen?open:undefined}
      onKeyDown={onOpen?(e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();open(e);}}):undefined}
    >
      {interactive&&hovered?(
        <Suspense fallback={staticThumb}>
          <LiveOrbit url={url} compact active camera={DEFAULT_THUMB_CAMERA} onOpen={onOpen} onDragStateChange={handleDragState}/>
        </Suspense>
      ):(
        <>
          {staticThumb}
          <OrbitLoader ready={status!=="loading"} label="Loading 3D preview"/>
          {status==="failed"&&<Meta>No preview</Meta>}
        </>
      )}
    </div>
  );
}

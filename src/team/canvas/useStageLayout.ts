import {startTransition,useCallback,useEffect,useRef,useState,type RefObject} from "react";
import type {WorkbenchPorts} from "../../ds";

/** Where each block's ports sit, measured by the block and batched per frame, so wires land on their input row. */
export function useBatchedPorts(){
  const [ports,setPorts]=useState<Record<string,WorkbenchPorts>>({});
  const pendingPortsRef=useRef<Record<string,WorkbenchPorts>>({}),portsRafRef=useRef<number|null>(null);
  const reportPorts=useCallback((id:string,next:WorkbenchPorts)=>{
    pendingPortsRef.current[id]=next;
    if(portsRafRef.current!==null)return;
    portsRafRef.current=requestAnimationFrame(()=>{
      portsRafRef.current=null;
      const batch=pendingPortsRef.current;pendingPortsRef.current={};
      const entries=Object.entries(batch);if(!entries.length)return;
      startTransition(()=>setPorts(old=>{
        let changed=false;const copy={...old};
        for(const [key,value] of entries){
          const prev=old[key];
          if(!prev||prev.out!==value.out||prev.inputs.length!==value.inputs.length||prev.inputs.some((v,i)=>v!==value.inputs[i])){
            copy[key]=value;changed=true;
          }
        }
        return changed?copy:old;
      }));
    });
  },[]);
  useEffect(()=>()=>{if(portsRafRef.current!==null){cancelAnimationFrame(portsRafRef.current);portsRafRef.current=null;}},[]);
  return {ports,reportPorts};
}

/** The stage's size and on-screen box, kept current through resizes and scrolls. `mounted`: the stage exists. */
export function useStageSize(stage:RefObject<HTMLDivElement|null>,mounted:boolean){
  const [stageSize,setStageSize]=useState(()=>({w:typeof window!=="undefined"&&window.innerWidth?window.innerWidth:1200,h:typeof window!=="undefined"&&window.innerHeight?window.innerHeight:800}));
  const stageRectRef=useRef<DOMRect|null>(null);
  useEffect(()=>{
    const el=stage.current;if(!el)return;
    const sync=()=>{
      stageRectRef.current=el.getBoundingClientRect();
      if(el.clientWidth>0&&el.clientHeight>0)setStageSize(old=>old.w===el.clientWidth&&old.h===el.clientHeight?old:{w:el.clientWidth,h:el.clientHeight});
    };
    sync();
    const ro=typeof ResizeObserver!=="undefined"?new ResizeObserver(sync):null;ro?.observe(el);
    window.addEventListener("resize",sync);window.addEventListener("scroll",sync,true);
    return()=>{ro?.disconnect();window.removeEventListener("resize",sync);window.removeEventListener("scroll",sync,true);};
  },[mounted]);  // the stage mounts once the board has loaded; before that it kept the window's size
  return {stageSize,stageRectRef};
}

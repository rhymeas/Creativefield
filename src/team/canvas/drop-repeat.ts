/** A material drop's one second try: drawn again with another seed when the first answer ran past its part,
 *  and pasted only when it ran past less. Kept in this tab, by the part mask: a drop finished after a reload lands as
 *  it was first drawn. Cancel on the drop stops the second run too. */
import {workspacePath,type Call,type Run} from "../api";
import {awaitRun} from "../run-poll";
import {SPILL} from "../../image/drop-spill";

type Repeat={runId:string;/** The drop's own answer is here: what is left is the second try. */answered?:boolean;draw:()=>Promise<string|undefined>;stop:()=>void};
const repeats=new Map<string,Repeat>();
/** Old drops that were never stitched here are forgotten. */
const KEPT=32;

export function keepRepeat(partMask:string,o:{call:Call;workspaceId:string;/** The drop's own run. */runId:string;send:()=>Promise<Run>}){
  let stopped=false,second:string|undefined;
  const cancel=()=>{if(second)void o.call(workspacePath(o.workspaceId,`runs/${encodeURIComponent(second)}/cancel`),"POST",{}).catch(()=>undefined);};
  repeats.set(partMask,{runId:o.runId,stop:()=>{stopped=true;cancel();},draw:async()=>{
    if(stopped)return undefined;
    const posted=await o.send();second=posted.id;
    /* Cancel pressed while it was being sent. */
    if(stopped)cancel();
    const done=await awaitRun(o.call,o.workspaceId,posted,1500);
    return !stopped&&done.state==="succeeded"?done.output_ids[0]:undefined;
  }});
  while(repeats.size>KEPT)repeats.delete(repeats.keys().next().value!);
}

/** Cancel on a drop: no second try, or no more of it. True when the drop already has its first answer: Cancel then only
 *  means "stop trying", and that answer lands, as after a reload. */
export function stopRepeat(runId:string):boolean{
  let answered=false;
  for(const repeat of repeats.values())if(repeat.runId===runId){repeat.stop();answered||=!!repeat.answered;}
  return answered;
}

/** The answer to paste: the drop's own, or the second one if the first repainted the neighbour and the second less so.
 *  A second run that fails or is stopped leaves the first. `spill` measures an answer (drop-spill.ts). */
export async function bestAnswer(partMask:string|undefined,first:string,spill:(answerId:string)=>Promise<number>):Promise<string>{
  const repeat=partMask?repeats.get(partMask):undefined;
  if(!repeat)return first;
  repeat.answered=true;
  try{
    const ran=await spill(first);
    if(ran<=SPILL.limit)return first;
    const second=await repeat.draw();
    return second&&await spill(second)<ran?second:first;
  }catch{return first;}
  finally{repeats.delete(partMask!);}
}

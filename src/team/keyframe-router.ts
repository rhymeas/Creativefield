import type {RouterModel} from '../capabilities/router-models';
import type {Keyframe} from './keyframe-plan';

/** One Comfy Router run per segment: keyframe n is the first frame, keyframe n+1 the last. Seedance takes whole
    seconds within its limits, so each segment's length is rounded into them; an empty prompt gets a plain
    transition sentence, as the model needs words. */
export function routerSegmentRuns(m:RouterModel,projectId:string,frames:Keyframe[],prompts:string[],fps:number){
 if(frames.length<2||frames.some(f=>!f.assetId))throw new Error('Add a picture to every keyframe.');
 const duration=m.controls.find(c=>c.id==='duration'),min=duration?.min??1,max=duration?.max??30;
 const defaults=Object.fromEntries(m.controls.map(c=>[c.id,c.default]));
 return frames.slice(1).map((end,i)=>{
  const seconds=(end.frame-frames[i].frame)/fps;
  return {projectId,idempotencyKey:crypto.randomUUID(),capabilityId:m.id,version:'1.0.0',routeId:'router',
   inputs:{start_image:frames[i].assetId,end_image:end.assetId},
   controls:{...defaults,prompt:(prompts[i]??'').trim()||'A smooth, natural transition from the first frame to the last frame.',duration:Math.min(max,Math.max(min,Math.round(seconds)))},
   audioPolicy:'mute' as const,consent:{cloudCredits:true as const}};
 });
}

/** What a press that stopped part way keeps of each clip: its send key, and whether the server took it. */
export type ClipSends=Record<string,{key:string;accepted?:boolean}>;
const clipKey=(index:number,{idempotencyKey:_,...what}:ReturnType<typeof routerSegmentRuns>[number])=>JSON.stringify([index,what]);
/** How many of these clips an earlier press already paid for: the next press leaves them out. */
export const takenClips=(runs:ReturnType<typeof routerSegmentRuns>,kept:ClipSends)=>runs.filter((run,index)=>kept[clipKey(index,run)]?.accepted).length;

/** Sends the clips one after another and says how many it sent. Pressed again after a failure, a taken clip is left out and an unanswered one goes
    under its old key, so nothing is paid for twice. A changed clip is a new one; once all are taken, nothing is kept. */
export async function sendSegmentRuns(runs:ReturnType<typeof routerSegmentRuns>,kept:ClipSends,keep:(next:ClipSends)=>void,send:(run:ReturnType<typeof routerSegmentRuns>[number])=>Promise<unknown>){
 let sent=0;
 for(const [index,run] of runs.entries()){
  const known=kept[clipKey(index,run)]??={key:run.idempotencyKey};
  if(known.accepted)continue;
  keep(kept);
  await send({...run,idempotencyKey:known.key as typeof run.idempotencyKey});
  known.accepted=true;keep(kept);sent++;
 }
 keep({});
 return sent;
}

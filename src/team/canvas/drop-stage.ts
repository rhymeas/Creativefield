/** What a material drop is doing after Apply, said in plain words on its placeholder (user list 2026-12-02, item 2).
 *
 *  | stage    | entered by                               | says                                  | leaves by                          |
 *  |----------|------------------------------------------|---------------------------------------|------------------------------------|
 *  | waiting  | Apply behind another drop on the picture; | "Waiting for the GPU"                 | its turn → reading; run running →  |
 *  |          | the run pending, staged or submitting     |                                       | applying                           |
 *  | reading  | Apply (its turn)                         | "Reading the part and its light"      | run sent → waiting / applying      |
 *  | applying | the run running                          | "Applying fur · ~15 s" (the time goes | run succeeded → blending; failed → |
 *  |          |                                          | once it has passed)                   | ProblemBar                         |
 *  | blending | the model's frame is back                | "Blending the edges"                  | stitched → the result lands        |
 *  | stopping | Cancel                                   | "Stopping"                            | the run ends → gone, no result     |
 *
 *  Cancel leaves every stage: before the run is sent nothing is sent, a sent run is cancelled, a frame being blended
 *  is dropped. A cancelled drop never lands a result and never reports a problem. */
import {aboutTime} from "../RunDevelop";

export type DropStage=
  | {kind:"waiting"}
  | {kind:"reading"}
  | {kind:"applying";/** The material as the vision model named it. */material?:string;/** Usual seconds of this edit here. */usual?:number;/** When the run started (ms). */since:number}
  | {kind:"blending"}
  | {kind:"stopping"};

/** The stage a run's state puts the drop in; the run's start is kept once it is running. */
export function stageOfRun(state:string,previous:DropStage,material?:string,usual?:number,now=Date.now()):DropStage{
  if(previous.kind==="stopping"||state==="cancel_requested")return {kind:"stopping"};
  if(state==="running")return previous.kind==="applying"?{...previous,material:previous.material??material,usual:previous.usual??usual}:{kind:"applying",material,usual,since:now};
  if(state==="succeeded")return {kind:"blending"};
  return {kind:"waiting"};
}

/** Shortens verbose vision material descriptions so the status chip stays compact and scannable. */
export function shortMaterial(raw?:string):string{
  const trimmed=(raw??"").trim();
  if(!trimmed)return "material";
  const core=trimmed.split(/\s*(?:[,;]|\b(?:with|featuring|in|and)\b)\s*/i)[0].trim();
  if(core.length<=20)return core;
  const words=core.split(/\s+/);
  const head=words.length>2?words.slice(-2).join(" "):core;
  return head.length<=22?head:`${head.slice(0,21)}…`;
}

/** The stage in words. The usual time shows only while it has not passed (then the words alone, no countdown). */
export function dropStageText(stage:DropStage,now=Date.now()):string{
  switch(stage.kind){
    case "waiting":return "Waiting for GPU";
    case "reading":return "Reading part";
    case "blending":return "Blending";
    case "stopping":return "Stopping";
    case "applying":{
      const what=`Applying ${shortMaterial(stage.material)}`;
      const left=stage.usual?stage.usual-(now-stage.since)/1000:0;
      return left>=1?`${what} · ${aboutTime(stage.usual!)}`:what;
    }
  }
}

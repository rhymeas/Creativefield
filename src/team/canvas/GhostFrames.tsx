/** The tiles that hold a result's place on the board (placeholders.ts): being made, or failed until tried again or
 *  removed. A viewer sees them and can do neither. */
import type {PointerEvent as ReactPointerEvent} from "react";
import {ResultSlot,ShimmerText,SparkleLoader,WorkbenchFrame,WorkbenchMaskOverlay,WorkbenchMedia} from "../../ds";
import type {Run} from "../api";
import {FailedRunTile,type RetryConsent} from "../run-failures";
import {RunDevelop} from "../RunDevelop";
import {ghostId,type MediaItem} from "./board";
import {dropStageText,type DropStage} from "./drop-stage";
import type {Corner} from "./resize";
import {isStarting} from "./starting";
import {pictureSrc} from "./viewport";

type Props={
  ghosts:readonly MediaItem[];dropGhosts:ReadonlyMap<string,{owner:MediaItem;mask?:string;id:string;stage:DropStage}>;
  runsById:ReadonlyMap<string,Run>;selected:ReadonlySet<string>;canEdit:boolean;zoom:number;workspaceId:string;src:(item:MediaItem)=>string;
  onResize:(ghost:MediaItem,corner:Corner,event:ReactPointerEvent<HTMLElement>)=>void;onPress:(ghost:MediaItem,event:ReactPointerEvent<HTMLDivElement>)=>void;
  onStopDrop:(id:string)=>void;/** Stops the run, or takes a failed one off. */onStop:(runId:string)=>void;
  picture:(runId:string)=>string|undefined;onRetry:(runId:string,consent?:RetryConsent)=>unknown;
};

export function GhostFrames({ghosts,dropGhosts,runsById,selected,canEdit,zoom,workspaceId,src,onResize,onPress,onStopDrop,onStop,picture,onRetry}:Props){
  return <>{ghosts.map(ghost=>{
    const runId=ghost.runId,movable=canEdit&&!!runId&&!runId.startsWith("drop:")&&!isStarting(runId);
    const drop=runId?dropGhosts.get(runId):undefined,run=runId&&!drop?runsById.get(runId):undefined;
    return <WorkbenchFrame key={ghost.id} x={ghost.x} y={ghost.y} w={ghost.w} h={ghost.h} kind="media" label={runsById.get(runId??"")?.state==="failed"?"Failed":"Generating"} selected={!!runId&&selected.has(ghostId(runId))}
      onResizeStart={movable?(corner,event)=>onResize(ghost,corner,event):undefined}
      onPointerDown={movable?event=>{if(event.button!==0||(event.target as HTMLElement).closest("button,a,dialog,[role=dialog]"))return;event.stopPropagation();onPress(ghost,event);}:undefined}>
      {drop?<><WorkbenchMedia kind="image" src={pictureSrc(src(drop.owner),ghost.w*zoom,window.devicePixelRatio||1)} label="Generating"/><WorkbenchMaskOverlay mask={drop.mask} photo={src(drop.owner)} pending dim stage={{text:dropStageText(drop.stage),onCancel:()=>onStopDrop(drop.id)}}/></>
        :run?.state==="failed"?<FailedRunTile run={run} kind="image" picture={picture(run.id)} onRetry={canEdit?consent=>onRetry(run.id,consent):undefined} onRemove={canEdit?()=>onStop(run.id):undefined}/>
        :run?<RunDevelop workspaceId={workspaceId} run={run} onCancel={canEdit?()=>onStop(run.id):undefined}/>
        :<ResultSlot status={<SparkleLoader size="sm" label="Generating"/>}><ShimmerText>Generating</ShimmerText></ResultSlot>}
    </WorkbenchFrame>;
  })}</>;
}

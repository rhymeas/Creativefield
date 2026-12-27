/* A selected clip's frame actions: Save frame to canvas, and Render this frame (the frame where the clip stands,
   redrawn sharp at high resolution against the clip's picture, user 2026-12-07). */
import {ImageDown,Sparkles} from "lucide-react";
import {IconButton} from "../../ds";
import type {MediaItem} from "./board";
import {clipTime} from "./useCanvasActions";

type FrameAction=(clip:MediaItem,seconds:number)=>Promise<void>;
export function ClipFrameButtons({clip,onSave,onRender}:{clip:MediaItem;onSave:FrameAction;onRender:FrameAction}){
  const at=()=>clipTime(clip);
  return <>
    <IconButton data-once label="Save frame to canvas" onClick={()=>void onSave(clip,at())}><ImageDown size={16}/></IconButton>
    <IconButton data-once label="Render this frame in high resolution" onClick={()=>void onRender(clip,at())}><Sparkles size={16}/></IconButton>
  </>;
}

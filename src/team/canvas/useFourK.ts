/* The board's half of Resolution 4K (four-k.ts): when a 4K card's pictures land, each goes through the canvas upscaler
   once, its placeholder beside the picture like Upscale, and the card forgets the run. A board opened later finishes
   what was still due. Nothing waits on a missing upscaler: the step stays due until one is ready. */
import {useEffect,useRef} from "react";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {isBlock,itemById,updateItem,type BlockItem,type Board,type MediaItem} from "./board";
import {dueFourK,fourKMegapixels} from "./four-k";
import type {PictureAction} from "./blocks";

type Change=(fn:(board:Board)=>Board,record?:boolean)=>void;
type RunPicture=(action:PictureAction,owner:MediaItem,inputs:readonly MediaItem[],label:string,extra?:Record<string,string|number|boolean>)=>Promise<unknown[]>;

export function useFourK({board,change,runPicture,upscaler,canEdit}:{board:Board|null|undefined;change:Change;runPicture:RunPicture;upscaler:CapabilityManifestV2|undefined;canEdit:boolean}){
  /* Runs already handed to the upscaler in this tab: the board's own record is cleared a moment later. */
  const sent=useRef(new Set<string>());
  useEffect(()=>{
    if(!board||!upscaler||!canEdit)return;
    for(const step of dueFourK(board)){
      if(sent.current.has(step.runId))continue;
      sent.current.add(step.runId);
      void (async()=>{
        for(const picture of step.pictures){
          const megapixels=fourKMegapixels(upscaler,picture.w,picture.h);
          if(megapixels)await runPicture("upscale",picture,[picture],"4K",{megapixels});
        }
        change(b=>{const card=itemById(b,step.blockId);return isBlock(card)?updateItem<BlockItem>(b,step.blockId,{fourK:(card.fourK??[]).filter(id=>id!==step.runId)}):b;},false);
      })();
    }
  },[board,upscaler,canEdit,change,runPicture]);
}

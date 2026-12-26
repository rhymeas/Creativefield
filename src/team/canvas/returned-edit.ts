import {itemById,isMedia,placeResults,updateItem,type Board,type MediaItem} from "./board";

/** Apply a returned FotoField edit to a board and report which item(s) to select and frame immediately. */
export function applyReturnedCanvasEdit(
  board:Board,
  returned:{itemId:string;assetId:string;mode:"replace"|"copy"},
  aspect:number,
):{board:Board;selectedId?:string;focusIds:string[]}{
  const owner=itemById(board,returned.itemId);
  if(!isMedia(owner))return {board,focusIds:[]};
  const safeAspect=aspect&&Number.isFinite(aspect)&&aspect>0?aspect:owner.w/Math.max(1,owner.h)||1;
  if(returned.mode==="copy"){
    const runId=`edit-${returned.assetId}`;
    const next=placeResults(board,[{runId,blockId:owner.id,assetId:returned.assetId,kind:"image",aspect:safeAspect,name:`${owner.name??"Picture"} (edited)`}]);
    const copy=next.items.find((item):item is MediaItem=>isMedia(item)&&item.runId===runId&&item.assetId===returned.assetId);
    return {board:next,selectedId:copy?.id??owner.id,focusIds:copy?[owner.id,copy.id]:[owner.id]};
  }
  const next=updateItem<MediaItem>(board,returned.itemId,{assetId:returned.assetId,h:Math.round(owner.w/safeAspect),...(owner.runId?{editedFrom:owner.editedFrom??owner.assetId}:{})});
  return {board:next,selectedId:returned.itemId,focusIds:[returned.itemId]};
}

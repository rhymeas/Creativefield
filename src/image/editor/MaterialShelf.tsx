import {useEffect} from "react";
/** FotoField's material library: the workspace's saved materials (src/team/materials.ts) as a MaterialTray beside the
 *  picture, and the person's quick-access boxes beside it, the same shelf as on a Canvas board (TrayShelf,
 *  useQuickBoxes); a tile dragged onto a part is FotoField's material drop. Hovering the shelf offers a + that makes a
 *  new box (user 2026-12-10). Shown only when materials or boxes exist (rule 26). */
import type {Call} from "../../team/api";
import {CanvasShelf} from "../../team/canvas/CanvasShelf";
import {useQuickBoxes} from "../../team/canvas/useQuickBoxes";
import {useWorkspaceMaterials} from "../../team/canvas/useMaterialLibrary";

export function MaterialShelf({workspaceId,call,canEdit,onError}:{workspaceId:string;call:Call;canEdit:boolean;onError:(message:string)=>void}){
  const boxes=useQuickBoxes({call,workspaceId,onError});
  const library=useWorkspaceMaterials({call,workspaceId,onError,refreshOnReturn:true});
  if(!library.tiles.length&&!boxes.boxes.length)return null;
  return <div className="cf-editor-materials">
    <CanvasShelf materials={library} boxes={boxes} canEdit={canEdit}/>
  </div>;
}

/** An Escape or a drop back onto the shelf leaves the stage without a stage drop event. */
export function useMaterialDragReset(active:boolean,setActive:(value:boolean)=>void,hovered:{current:number}){
  useEffect(()=>{
    if(!active)return;
    const reset=()=>{setActive(false);hovered.current=-1;};
    window.addEventListener("dragend",reset);
    return()=>window.removeEventListener("dragend",reset);
  },[active,setActive,hovered]);
}

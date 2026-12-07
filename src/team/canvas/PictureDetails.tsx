/** Details of a thing on the board (the toolbar's Details): the shared file details (file-details.tsx) with the
 *  board's name for it and a material drop's part. A key frame saved from a clip has no run of its own. */
import type {Call} from "../api";
import {FileDetails} from "../file-details";
import type {DropRecord,MediaItem} from "./board";

export function PictureDetails({call,workspaceId,item,titles,drop}:{call:Call;workspaceId:string;item:MediaItem;titles:Record<string,string>;
  /** The drop that made it, when a material drop did. */drop?:DropRecord}){
  return <FileDetails call={call} workspaceId={workspaceId} assetId={item.assetId} runId={item.runId&&!item.runId.startsWith("frame-")?item.runId:undefined}
    titles={titles} name={item.name}
    extra={drop?[{label:"Material drop",value:[drop.part||"Part",drop.scale!==1?`texture ×${drop.scale}`:""].filter(Boolean).join(" · ")}]:[]}/>;
}

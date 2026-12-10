/** Quick-access boxes (user 2026-12-09: "boxes the user makes, as many as they like, whatever they hold, a quick access
 *  library"): a box is a named element of kind "box" in the workspace that points at any of its pictures and clips.
 *  The canvas shows each box beside the material tray as a MaterialTray, folded until clicked. Nothing is copied: an
 *  item stays where it is and every project uses it there (server/library-assets.ts). */
import {workspacePath,type Call} from "./api";
import type {ElementRow} from "./materials";
import type {MaterialTile} from "../ds";

export type BoxItem={assetId:string;name:string;mediaType:string};
export type QuickBox={id:string;name:string;items:BoxItem[]};

/** The boxes among the workspace's elements, oldest first (the order they were made), each in the order it was filled. */
export function boxesFromRows(rows:readonly ElementRow[]):QuickBox[]{
  return rows.filter(row=>row.kind==="box").sort((a,b)=>String(a.created_at??"").localeCompare(String(b.created_at??"")))
    .map(row=>({id:row.id,name:row.name,items:row.assets.map(a=>({assetId:a.id,name:a.name??"",mediaType:a.media_type??"image"}))}));
}
export const listBoxes=async(call:Call,workspaceId:string)=>boxesFromRows(await call<ElementRow[]>(workspacePath(workspaceId,"elements")));
export async function createBox(call:Call,workspaceId:string,name:string):Promise<QuickBox>{
  const made=await call<{id:string;name:string}>(workspacePath(workspaceId,"elements"),"POST",{name,kind:"box",assetIds:[]});
  return {id:made.id,name:made.name,items:[]};
}
export const renameBox=(call:Call,workspaceId:string,id:string,name:string)=>call(workspacePath(workspaceId,`elements/${id}`),"PATCH",{name});
export const deleteBox=(call:Call,workspaceId:string,id:string)=>call<void>(workspacePath(workspaceId,`elements/${id}`),"DELETE");
/** Puts a picture or clip in a box; the answer says what it is, so its tile can show it. */
export async function addToBox(call:Call,workspaceId:string,id:string,assetId:string):Promise<BoxItem>{
  const asset=await call<{id:string;name:string;media_type:string}>(workspacePath(workspaceId,`elements/${id}/assets`),"POST",{assetId});
  return {assetId:asset.id,name:asset.name,mediaType:asset.media_type};
}
export const takeFromBox=(call:Call,workspaceId:string,id:string,assetId:string)=>call<void>(workspacePath(workspaceId,`elements/${id}/assets/${assetId}`),"DELETE");

/** A box item's drag data: a Library picture's, so every drop target reads it; `media` tells a board to place a clip. */
export const boxDragData=(item:BoxItem)=>JSON.stringify({type:"asset",value:item.assetId,...(item.mediaType==="video"?{media:"video"}:{})});
/** A tray tile for a box item: its small copy (a clip shows its first frame) and its full file for the viewer. */
export const boxTile=(item:BoxItem,src:(assetId:string)=>string,fullSrc:(assetId:string)=>string):MaterialTile=>({id:item.assetId,name:item.name||"Untitled",
  src:item.mediaType==="video"?fullSrc(item.assetId):src(item.assetId),fullSrc:fullSrc(item.assetId),dragData:boxDragData(item),video:item.mediaType==="video"});

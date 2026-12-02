/** Saved materials (user brief 2026-12-01: a material library): a material is one named picture kept in the
 *  workspace's elements (kind "material"), so every board, project and FotoField can use it. A MaterialTray shows
 *  them as tiles; dragging one onto a part of a picture is a material drop. A tile carries the same drag data as a
 *  Library picture, so every drop target that reads Library pictures reads materials too. */
import {workspacePath,type Call} from "./api";

export type SavedMaterial={id:string;name:string;assetId:string;projectId:string|null};
type ElementRow={id:string;name:string;kind:string;assets:Array<{id:string;project_id:string|null}>};

export async function listMaterials(call:Call,workspaceId:string):Promise<SavedMaterial[]>{
  const rows=await call<ElementRow[]>(workspacePath(workspaceId,"elements"));
  return rows.filter(row=>row.kind==="material"&&row.assets.length>0).map(row=>({id:row.id,name:row.name,assetId:row.assets[0].id,projectId:row.assets[0].project_id}));
}
export async function saveMaterial(call:Call,workspaceId:string,projectId:string,name:string,assetId:string):Promise<SavedMaterial>{
  const made=await call<{id:string;name:string}>(workspacePath(workspaceId,"elements"),"POST",{name,kind:"material",assetIds:[assetId]});
  return {id:made.id,name:made.name,assetId,projectId};
}
/** A tile's drag data: a Library picture's ({type:"asset"}), so the canvas, FotoField and the Simple chat read it as is. */
export const materialDragData=(material:Pick<SavedMaterial,"assetId">)=>JSON.stringify({type:"asset",value:material.assetId});

/** Saved materials (user brief 2026-12-01: a material library): a material is one named picture kept in the
 *  workspace's elements (kind "material"), so every board, project and FotoField can use it. A MaterialTray shows
 *  them as tiles; dragging one onto a part of a picture is a material drop. A tile carries the same drag data as a
 *  Library picture, so every drop target that reads Library pictures reads materials too.
 *  2026-12-02: a material has a folder and, once its background Extract run is done, a swatch (material-swatch.ts);
 *  the swatch is what its tile shows and what a drop applies. A material stays where it was saved and is used there from
 *  every project (a library picture, server/library-assets.ts): nothing is copied. */
import {workspacePath,type Call,type Run} from "./api";

export type SavedMaterial={id:string;name:string;assetId:string;projectId:string|null;folder:string|null;
  /** The extracted flat material, once made. */swatchAssetId:string|null;/** The run making it. */swatchRun:string|null;
  /** Its place in the tray (dragged there); null for one not placed yet, which comes first. */order:number|null};
export type ElementRow={id:string;name:string;kind:string;created_at?:string;settings?:{folder?:string|null;swatch?:string|null;swatchRun?:string|null;order?:number|null}|null;
  assets:Array<{id:string;project_id:string|null;name?:string;media_type?:string}>};

export async function listMaterials(call:Call,workspaceId:string):Promise<SavedMaterial[]>{
  return materialsFromRows(await call<ElementRow[]>(workspacePath(workspaceId,"elements")));
}
/** The materials among the workspace's elements (one parser for the canvas and FotoField). */
export function materialsFromRows(rows:readonly ElementRow[]):SavedMaterial[]{
  return orderMaterials(rows.filter(row=>row.kind==="material"&&row.assets.length>0).map(row=>({id:row.id,name:row.name,assetId:row.assets[0].id,projectId:row.assets[0].project_id,
    folder:row.settings?.folder??null,swatchAssetId:row.settings?.swatch??null,swatchRun:row.settings?.swatchRun??null,order:row.settings?.order??null})));
}
/** In tray order: placed ones by their place, ones not placed yet first (newest first, as listed). */
export const orderMaterials=(list:readonly SavedMaterial[])=>[...list].sort((a,b)=>(a.order??-1)-(b.order??-1));
export async function saveMaterial(call:Call,workspaceId:string,projectId:string,name:string,assetId:string):Promise<SavedMaterial>{
  const made=await call<{id:string;name:string}>(workspacePath(workspaceId,"elements"),"POST",{name,kind:"material",assetIds:[assetId]});
  return {id:made.id,name:made.name,assetId,projectId,folder:null,swatchAssetId:null,swatchRun:null,order:null};
}
/** Rename, file into a folder (null takes it out), place it in the tray, or record its swatch run or swatch. */
export const updateMaterial=(call:Call,workspaceId:string,id:string,patch:{name?:string;folder?:string|null;swatch?:string|null;swatchRun?:string|null;order?:number|null})=>
  call(workspacePath(workspaceId,`elements/${id}`),"PATCH",patch);
export const deleteMaterial=(call:Call,workspaceId:string,id:string)=>
  call<void>(workspacePath(workspaceId,`elements/${id}`),"DELETE");
/** The picture a material stands for: its swatch once made, the saved picture until then. */
export const materialAsset=(material:Pick<SavedMaterial,"assetId"|"swatchAssetId">)=>material.swatchAssetId??material.assetId;
/** A tile's drag data: a Library picture's ({type:"asset"}), so the canvas, FotoField and the Simple chat read it as is;
 *  `material` says it came from the tray, so a board does not place it as a picture when it lands on no part. */
export const materialDragData=(material:Pick<SavedMaterial,"id"|"assetId"|"swatchAssetId">)=>JSON.stringify({type:"asset",value:materialAsset(material),material:material.id});

/** A tray tile for a material: its swatch (or picture) at `src`, its folder, and whether its swatch is being made. */
export const materialTile=(material:SavedMaterial,src:(assetId:string)=>string,fullSrc?:(assetId:string)=>string)=>({id:material.id,name:material.name,src:src(materialAsset(material)),
  fullSrc:(fullSrc??src)(materialAsset(material)),dragData:materialDragData(material),folder:material.folder,extracting:!!material.swatchRun&&!material.swatchAssetId});

/** Finishes swatches whose runs are done: a succeeded run's picture becomes the swatch; a failed or cancelled one
 *  clears the run and the saved picture stays. Returns the list with what changed. */
export async function settleSwatches(call:Call,workspaceId:string,materials:readonly SavedMaterial[]):Promise<SavedMaterial[]>{
  return Promise.all(materials.map(async material=>{
    if(!material.swatchRun||material.swatchAssetId)return material;
    const run=await call<Run>(workspacePath(workspaceId,`runs/${material.swatchRun}`)).catch(()=>null);
    if(!run)return material;
    if(run.state==="succeeded"&&run.output_ids[0]){await updateMaterial(call,workspaceId,material.id,{swatch:run.output_ids[0],swatchRun:null});return {...material,swatchAssetId:run.output_ids[0],swatchRun:null};}
    if(run.state==="failed"||run.state==="canceled"){await updateMaterial(call,workspaceId,material.id,{swatchRun:null});return {...material,swatchRun:null};}
    return material;
  }));
}

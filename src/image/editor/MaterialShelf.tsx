/** FotoField's material library: the workspace's saved materials (src/team/materials.ts) as a MaterialTray over the
 *  picture; a tile dragged onto a part is FotoField's material drop. Shown only when materials exist (rule 26). */
import {useEffect,useState} from "react";
import {MaterialTray} from "../../ds";
import {assetUrl,workspacePath} from "../../team/api";
import {materialDragData,type SavedMaterial} from "../../team/materials";

export function MaterialShelf({workspaceId}:{workspaceId:string}){
  const [materials,setMaterials]=useState<SavedMaterial[]>([]);
  useEffect(()=>{let current=true;
    void fetch(`/api/v1${workspacePath(workspaceId,"elements")}`,{credentials:"same-origin"}).then(r=>r.ok?r.json():[]).then((rows:Array<{id:string;name:string;kind:string;assets:Array<{id:string;project_id:string|null}>}>)=>{
      if(current)setMaterials(rows.filter(row=>row.kind==="material"&&row.assets.length>0).map(row=>({id:row.id,name:row.name,assetId:row.assets[0].id,projectId:row.assets[0].project_id})));}).catch(()=>{});
    return()=>{current=false;};},[workspaceId]);
  if(!materials.length)return null;
  return <div className="cf-editor-materials"><MaterialTray items={materials.map(m=>({id:m.id,name:m.name,src:assetUrl(workspaceId,m.assetId),dragData:materialDragData(m)}))}/></div>;
}

/** FotoField's material library: the workspace's saved materials (src/team/materials.ts) as a MaterialTray over the
 *  picture; a tile dragged onto a part is FotoField's material drop. Shown only when materials exist (rule 26). */
import {useEffect,useState} from "react";
import {MaterialTray} from "../../ds";
import {assetUrl,workspacePath} from "../../team/api";
import {materialTile,materialsFromRows,type ElementRow,type SavedMaterial} from "../../team/materials";

export function MaterialShelf({workspaceId}:{workspaceId:string}){
  const [materials,setMaterials]=useState<SavedMaterial[]>([]);
  useEffect(()=>{let current=true;
    const load=()=>{void fetch(`/api/v1${workspacePath(workspaceId,"elements")}`,{credentials:"same-origin"}).then(r=>r.ok?r.json():[]).then((rows:ElementRow[])=>{
      if(current)setMaterials(materialsFromRows(rows));}).catch(()=>{});};
    const onHash=()=>{if(/^#(imageedit|fotofield)(\/|$)/.test(location.hash))load();};
    load();
    window.addEventListener("hashchange",onHash);
    return()=>{current=false;window.removeEventListener("hashchange",onHash);};},[workspaceId]);
  const remove=(id:string)=>{
    const before=materials;
    setMaterials(list=>list.filter(m=>m.id!==id));
    void fetch(`/api/v1${workspacePath(workspaceId,`elements/${id}`)}`,{method:"DELETE",credentials:"same-origin"})
      .then(r=>{if(!r.ok&&r.status!==404)throw new Error("Could not remove material");})
      .catch(()=>{setMaterials(before);});
  };
  if(!materials.length)return null;
  return <div className="cf-editor-materials"><MaterialTray items={materials.map(m=>materialTile(m,id=>assetUrl(workspaceId,id)))} onRemove={remove}/></div>;
}

/** FotoField's material library: the workspace's saved materials (src/team/materials.ts) as a MaterialTray over the
 *  picture, and the person's quick-access boxes beside it, the same shelf as on a Canvas board (TrayShelf,
 *  useQuickBoxes); a tile dragged onto a part is FotoField's material drop. Hovering the shelf offers a + that makes a
 *  new box (user 2026-12-10). Shown only when materials or boxes exist (rule 26). */
import {useEffect,useState} from "react";
import {MaterialTray,TrayShelf} from "../../ds";
import {assetUrl,workspacePath,type Call} from "../../team/api";
import {nextBoxName} from "../../team/canvas/CanvasShelf";
import {useQuickBoxes} from "../../team/canvas/useQuickBoxes";
import {materialTile,materialsFromRows,type ElementRow,type SavedMaterial} from "../../team/materials";

export function MaterialShelf({workspaceId,call,canEdit,onError}:{workspaceId:string;call:Call;canEdit:boolean;onError:(message:string)=>void}){
  const boxes=useQuickBoxes({call,workspaceId,onError}),[named,setNamed]=useState<string>();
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
  if(!materials.length&&!boxes.boxes.length)return null;
  return <div className="cf-editor-materials"><TrayShelf onCreate={canEdit?async()=>{const id=await boxes.create(nextBoxName(boxes.boxes.map(b=>b.name)));if(id)setNamed(id);}:undefined}>
    {materials.length>0&&<MaterialTray items={materials.map(m=>materialTile(m,id=>assetUrl(workspaceId,id)))} onRemove={canEdit?remove:undefined}/>}
    {boxes.boxes.map(box=><MaterialTray key={box.id} trayId={box.id} label={box.name} keepEmpty clips nameFirst={box.id===named} dropLabel={`Drop to keep in ${box.name}`}
      items={boxes.tiles(box)} fresh={boxes.fresh} onRemove={canEdit?assetId=>boxes.take(box.id,assetId):undefined}
      onRenameTray={canEdit?name=>{setNamed(undefined);boxes.rename(box.id,name);}:undefined} onDeleteTray={canEdit?()=>boxes.remove(box.id):undefined}
      onDropAsset={canEdit?assetId=>void boxes.add(box.id,assetId):undefined}/>)}
  </TrayShelf></div>;
}

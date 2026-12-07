/** The material library as the canvas uses it (rule 81): load, save (with its background swatch), rename, folders,
 *  and swatches that finish while the board is open. Rename and folder moves show at once and go back if the server
 *  refuses. One hook so the canvas, and later other screens, keep materials the same way. */
import {useCallback,useEffect,useState} from "react";
import {assetUrl,postRun,type Call,type Worker} from "../api";
import {deleteMaterial,listMaterials,materialTile,orderMaterials,saveMaterial,settleSwatches,updateMaterial,type SavedMaterial} from "../materials";
import type {CapabilityManifestV2 as Manifest} from "../../capabilities/types";
import {swatchRunBody} from "./material-swatch";
import {pictureSrc} from "./viewport";

/** How often a swatch still being made is checked. */
const SWATCH_CHECK_MS=15_000;

export function useMaterialLibrary({call,workspaceId,projectId,boardId,ready,catalogue,workers,onError}:{
  call:Call;workspaceId:string;projectId:string;boardId:string;ready:readonly Manifest[];catalogue:Manifest[];workers:Worker[];onError:(message:string)=>void;
}){
  const [materials,setMaterials]=useState<SavedMaterial[]>([]),[saving,setSaving]=useState(0),[fresh,setFresh]=useState<string>();
  useEffect(()=>{void listMaterials(call,workspaceId).then(setMaterials).catch(()=>{});},[call,workspaceId]);
  const extracting=materials.some(m=>m.swatchRun&&!m.swatchAssetId);
  useEffect(()=>{
    if(!extracting)return;
    const timer=setInterval(()=>{void settleSwatches(call,workspaceId,materials).then(next=>setMaterials(old=>old.map(m=>next.find(n=>n.id===m.id)??m))).catch(()=>{});},SWATCH_CHECK_MS);
    return()=>clearInterval(timer);
  },[extracting,materials,call,workspaceId]);

  /** Saves a picture as a material and starts its swatch in the background (when a material model is ready here). */
  const save=useCallback(async(assetId:string,name:string)=>{
    setSaving(n=>n+1);
    try{
      const saved=await saveMaterial(call,workspaceId,projectId,name,assetId);
      setMaterials(list=>[saved,...list]);setFresh(saved.id);
      const body=swatchRunBody({assetId,name},ready,catalogue,workers,{projectId,threadId:boardId});
      if(body){const run=await postRun(call,workspaceId,body);await updateMaterial(call,workspaceId,saved.id,{swatchRun:run.id});
        setMaterials(list=>list.map(m=>m.id===saved.id?{...m,swatchRun:run.id}:m));}
    }catch(e){onError((e as Error).message);}finally{setSaving(n=>n-1);}
  },[call,workspaceId,projectId,boardId,ready,catalogue,workers,onError]);
  const change=useCallback((ids:readonly string[],patch:{name?:string;folder?:string|null})=>{
    const before=materials;
    setMaterials(list=>list.map(m=>ids.includes(m.id)?{...m,...patch}:m));
    void Promise.all(ids.map(id=>updateMaterial(call,workspaceId,id,patch))).catch(e=>{setMaterials(before);onError((e as Error).message);});
  },[materials,call,workspaceId,onError]);

  /** The tray's new order for the tiles it shows: each takes its index as its place; only changed places are saved. */
  const reorder=useCallback((ids:readonly string[])=>{
    const before=materials,moved=ids.map((id,order)=>({id,order})).filter(({id,order})=>materials.find(m=>m.id===id)?.order!==order);
    if(!moved.length)return;
    setMaterials(list=>orderMaterials(list.map(m=>{const place=ids.indexOf(m.id);return place<0?m:{...m,order:place};})));
    void Promise.all(moved.map(({id,order})=>updateMaterial(call,workspaceId,id,{order}))).catch(e=>{setMaterials(before);onError((e as Error).message);});
  },[materials,call,workspaceId,onError]);

  const remove=useCallback((id:string)=>{
    const before=materials;
    setMaterials(list=>list.filter(m=>m.id!==id));
    void deleteMaterial(call,workspaceId,id).catch(e=>{setMaterials(before);onError((e as Error).message);});
  },[materials,call,workspaceId,onError]);

  const tiles=materials.map(m=>materialTile(m,id=>pictureSrc(assetUrl(workspaceId,id),88),id=>assetUrl(workspaceId,id)));
  return {materials,tiles,saving,fresh,save,reorder,remove,rename:(id:string,name:string)=>change([id],{name}),move:(ids:string[],folder:string|null)=>change(ids,{folder})};
}

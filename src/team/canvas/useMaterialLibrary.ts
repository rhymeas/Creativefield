/** The material library as the canvas uses it (rule 81): load, save (with its background swatch), rename, folders,
 *  and swatches that finish while the board is open. Rename and folder moves show at once and go back if the server
 *  refuses. One hook so Canvas and FotoField keep materials the same way. */
import type {Say} from "./CanvasProblems";
import {useCallback,useEffect,useRef,useState} from "react";
import {assetUrl,postRun,type Call,type Worker} from "../api";
import {deleteMaterial,listMaterials,materialTile,orderMaterials,saveMaterial,settleSwatches,updateMaterial,type SavedMaterial} from "../materials";
import type {CapabilityManifestV2 as Manifest} from "../../capabilities/types";
import {swatchRunBody} from "./material-swatch";
import {pictureSrc} from "./viewport";

/** How often a swatch still being made is checked. */
const SWATCH_CHECK_MS=15_000;

export function useMaterialLibrary({call,workspaceId,projectId,boardId,ready,catalogue,workers,onError}:{
  call:Call;workspaceId:string;projectId:string;boardId:string;ready:readonly Manifest[];catalogue:Manifest[];workers:Worker[];onError:Say;
}){
  const {setMaterials,...library}=useWorkspaceMaterials({call,workspaceId,onError});
  const [saving,setSaving]=useState(0),[fresh,setFresh]=useState<string>();
  /** Saves a picture as a material and starts its swatch in the background (when a material model is ready here). */
  const save=useCallback(async(assetId:string,name:string)=>{
    setSaving(n=>n+1);
    try{
      const saved=await saveMaterial(call,workspaceId,projectId,name,assetId);
      setMaterials(list=>[saved,...list]);setFresh(saved.id);
      const body=swatchRunBody({assetId,name},ready,catalogue,workers,{projectId,threadId:boardId});
      if(body){const run=await postRun(call,workspaceId,body);await updateMaterial(call,workspaceId,saved.id,{swatchRun:run.id});
        setMaterials(list=>list.map(m=>m.id===saved.id?{...m,swatchRun:run.id}:m));}
    }catch(e){onError((e as Error).message,"The material was not saved",()=>save(assetId,name));}finally{setSaving(n=>n-1);}
  },[call,workspaceId,projectId,boardId,ready,catalogue,workers,onError]);
  return {...library,saving,fresh,save};
}

/** Existing workspace materials need no board or model configuration. */
export function useWorkspaceMaterials({call,workspaceId,onError,refreshOnReturn=false}:{
  call:Call;workspaceId:string;onError:Say;refreshOnReturn?:boolean;
}){
  const [materials,setMaterials]=useState<SavedMaterial[]>([]);
  /* A read that failed must not look like "none saved": the tray says so and reads again. */
  const [failed,setFailed]=useState(""),[round,setRound]=useState(0);
  useEffect(()=>{
    let request=0;
    const load=()=>{
      const current=++request;
      void listMaterials(call,workspaceId).then(rows=>{if(current===request){setMaterials(rows);setFailed("");}}).catch(e=>{if(current===request)setFailed((e as Error).message);});
    };
    const onHash=()=>{if(/^#(imageedit|fotofield)(\/|$)/.test(location.hash))load();};
    load();
    if(refreshOnReturn)window.addEventListener("hashchange",onHash);
    return()=>{request++;window.removeEventListener("hashchange",onHash);};
  },[call,workspaceId,refreshOnReturn,round]);
  useEffect(()=>()=>setMaterials([]),[call,workspaceId]);
  const materialsRef=useRef(materials);
  materialsRef.current=materials;
  const extracting=materials.some(m=>m.swatchRun&&!m.swatchAssetId);
  useEffect(()=>{
    if(!extracting)return;
    let active=true,inFlight=false;
    const timer=setInterval(()=>{
      if(inFlight)return;
      const current=materialsRef.current;
      if(!current.some(m=>m.swatchRun&&!m.swatchAssetId))return;
      inFlight=true;
      void settleSwatches(call,workspaceId,current).then(next=>{
        if(!active)return;
        setMaterials(old=>{
          let changed=false;
          const updated=old.map(m=>{
            const found=next.find(n=>n.id===m.id);
            if(found&&(found.swatchAssetId!==m.swatchAssetId||found.swatchRun!==m.swatchRun)){
              changed=true;
              return {...m,swatchAssetId:found.swatchAssetId,swatchRun:found.swatchRun};
            }
            return m;
          });
          return changed?updated:old;
        });
      }).catch(()=>{}).finally(()=>{inFlight=false;});
    },SWATCH_CHECK_MS);
    return()=>{active=false;clearInterval(timer);};
  },[extracting,call,workspaceId]);

  const change=useCallback(function changeAll(ids:readonly string[],patch:{name?:string;folder?:string|null}){
    const before=materials;
    setMaterials(list=>list.map(m=>ids.includes(m.id)?{...m,...patch}:m));
    void Promise.all(ids.map(id=>updateMaterial(call,workspaceId,id,patch))).catch(e=>{setMaterials(before);onError((e as Error).message,patch.name===undefined?"The material was not moved":"The material was not renamed",()=>changeAll(ids,patch));});
  },[materials,call,workspaceId,onError]);

  /** The tray's new order for the tiles it shows: each takes its index as its place; only changed places are saved. */
  const reorder=useCallback(function reorderAll(ids:readonly string[]){
    const before=materials,moved=ids.map((id,order)=>({id,order})).filter(({id,order})=>materials.find(m=>m.id===id)?.order!==order);
    if(!moved.length)return;
    setMaterials(list=>orderMaterials(list.map(m=>{const place=ids.indexOf(m.id);return place<0?m:{...m,order:place};})));
    void Promise.all(moved.map(({id,order})=>updateMaterial(call,workspaceId,id,{order}))).catch(e=>{setMaterials(before);onError((e as Error).message,"The new order was not saved",()=>reorderAll(ids));});
  },[materials,call,workspaceId,onError]);

  const remove=useCallback(function removeOne(id:string){
    const before=materials;
    setMaterials(list=>list.filter(m=>m.id!==id));
    void deleteMaterial(call,workspaceId,id).catch(e=>{setMaterials(before);onError((e as Error).message,"The material was not removed",()=>removeOne(id));});
  },[materials,call,workspaceId,onError]);

  const tiles=materials.map(m=>materialTile(m,id=>pictureSrc(assetUrl(workspaceId,id),88),id=>assetUrl(workspaceId,id)));
  return {materials,tiles,failed,reload:()=>setRound(value=>value+1),setMaterials,reorder,remove,rename:(id:string,name:string)=>change([id],{name}),move:(ids:string[],folder:string|null)=>change(ids,{folder})};
}

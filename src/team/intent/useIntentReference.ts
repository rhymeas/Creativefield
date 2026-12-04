import {useEffect,useRef,useState} from "react";
import {assetUrl,workspacePath,type Asset,type Call} from "../api";
import {beginOperation,finishOperation,invalidateOperation,operationGate} from "../operation-gate";
import {currentIntentReference} from "./reference";
import {addReference,type ReferenceNotes} from "./references";
import type {ImageAnnotation} from "../../image/annotations";

/** The free input's reference pictures (Studio and the Simple chat): images from this project, added from the device,
 *  the Library or pasted (Ctrl+V). Studio keeps one (`max` 1: a new one replaces it); the Simple chat keeps up to four,
 *  each removable, annotatable and named @Image n in order. A late upload or lookup never replaces a newer choice or
 *  crosses into another project. States: empty, uploading (the list stays), ready (1..max), error (the list stays). */
export function useIntentReference({workspaceId,projectId,canCreate,call,max=1}:{workspaceId:string;projectId?:string;canCreate:boolean;call:Call;max?:number}){
  const [references,setReferences]=useState<Asset[]>([]),[notes,setNotes]=useState<ReferenceNotes>({}),[error,setError]=useState(""),[uploading,setUploading]=useState(false);
  const scope=useRef(""),gate=useRef(operationGate());
  scope.current=`${workspaceId}:${projectId??""}`;
  useEffect(()=>{invalidateOperation(gate.current);setUploading(false);setReferences([]);setNotes({});setError("");},[workspaceId,projectId]);
  function accept(asset:Asset){
    if(!projectId||asset.media_type!=="image"||!asset.content_type.startsWith("image/")||(asset.project_id!==null&&asset.project_id!==projectId))throw new Error("Choose an image from this project.");
    setReferences(list=>addReference(list,asset,max));setError("");
  }
  /** One reference: the first, or none (Studio and the single-picture paths read this). */
  const setReference=(asset:Asset|null)=>{setReferences(asset?[asset]:[]);setNotes({});};
  function clear(){invalidateOperation(gate.current);setUploading(false);setReferences([]);setNotes({});setError("");}
  const remove=(id:string)=>{setReferences(list=>list.filter(item=>item.id!==id));setNotes(({[id]:_gone,...rest})=>rest);};
  const annotate=(id:string,boxes:ImageAnnotation[])=>setNotes(current=>({...current,[id]:boxes}));
  async function load(read:()=>Promise<Asset>){
    const started=scope.current,epoch=beginOperation(gate.current,"reference");setUploading(true);setError("");
    try{const asset=await read();if(currentIntentReference(gate.current,epoch,started,scope.current))accept(asset);}
    catch(e){if(currentIntentReference(gate.current,epoch,started,scope.current))setError((e as Error).message);}
    finally{if(finishOperation(gate.current,epoch))setUploading(false);}
  }
  const fromAsset=(id:string)=>{if(projectId)void load(()=>call<Asset>(workspacePath(workspaceId,`assets/${encodeURIComponent(id)}`)));};
  const fromFile=(file:File)=>{if(!projectId||!canCreate)return;void load(async()=>{
    if(!["image/png","image/jpeg","image/webp"].includes(file.type))throw new Error("Choose a PNG, JPEG or WebP image.");
    const form=new FormData();form.append("file",file);
    return call<Asset>(workspacePath(workspaceId,`assets?projectId=${projectId}`),"POST",form);
  });};
  const reference:Asset|null=references.length?references[0]:null;
  /** The free input's reference props, the same for Studio and the Simple chat. */
  const dock={reference:reference?{name:reference.name,src:assetUrl(workspaceId,reference.id)}:undefined,
    references:references.map(item=>({id:item.id,name:item.name,src:assetUrl(workspaceId,item.id),boxes:notes[item.id]??[]})),
    referenceError:error,onReferenceFile:fromFile,onReferenceAsset:fromAsset,onRemoveReference:clear};
  return {reference,references,notes,setReference,error,setError,uploading,clear,remove,annotate,fromAsset,fromFile,dock};
}

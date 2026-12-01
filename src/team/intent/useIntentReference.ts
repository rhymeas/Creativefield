import {useEffect,useRef,useState} from "react";
import {assetUrl,workspacePath,type Asset,type Call} from "../api";
import {beginOperation,finishOperation,invalidateOperation,operationGate} from "../operation-gate";
import {currentIntentReference} from "./reference";

/** The free input's reference picture (Studio and the Simple chat): one image from this project, added from the
 *  device or the Library. A late upload or lookup never replaces a newer choice or crosses into another project. */
export function useIntentReference({workspaceId,projectId,canCreate,call}:{workspaceId:string;projectId?:string;canCreate:boolean;call:Call}){
  const [reference,setReference]=useState<Asset|null>(null),[error,setError]=useState(""),[uploading,setUploading]=useState(false);
  const scope=useRef(""),gate=useRef(operationGate());
  scope.current=`${workspaceId}:${projectId??""}`;
  useEffect(()=>{invalidateOperation(gate.current);setUploading(false);setReference(null);setError("");},[workspaceId,projectId]);
  function accept(asset:Asset){
    if(!projectId||asset.media_type!=="image"||!asset.content_type.startsWith("image/")||(asset.project_id!==null&&asset.project_id!==projectId))throw new Error("Choose an image from this project.");
    setReference(asset);setError("");
  }
  function clear(){invalidateOperation(gate.current);setUploading(false);setReference(null);setError("");}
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
  /** The free input's reference props, the same for Studio and the Simple chat. */
  const dock={reference:reference?{name:reference.name,src:assetUrl(workspaceId,reference.id)}:undefined,referenceError:error,onReferenceFile:fromFile,onReferenceAsset:fromAsset,onRemoveReference:clear};
  return {reference,setReference,error,setError,uploading,clear,fromAsset,fromFile,dock};
}

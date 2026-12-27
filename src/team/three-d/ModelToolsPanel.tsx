import {lazy,Suspense,useCallback,useEffect,useRef,useState} from "react";

import {Button,Canvas,Checkbox,EmptyState,GenerateButton,InlineSelect,LinkButton,Meta,Page,Panel,PanelSection,ShimmerText,SparkleLoader,Split,TextField,Toolbar,UploadSlot} from "../../ds";
import type {OrbitPreviewHandle} from "../../image/OrbitPreview";
import type {StudioShading} from "../../image/Studio3DViewer";
import type {CleanMeshPreset} from "./mesh-pipeline";
import type {MeshMetrics} from "../../image/mesh-clean";

import {assetUrl,composerAssets,uploadAsset,workspacePath,type Asset,type Call,type Project,type Workspace} from "../api";

import {WorkflowDescription} from "../workflow-info";
import {LibraryChoice} from "../LibraryChoice";

import {TeamMediaInput} from "../TeamMediaInput";
import {threeDContinuationHash,type ThreeDTool} from "./tools";
import {useActionProblem,useLatest} from "../action-problem";

const ThumbPreview=lazy(()=>import("../../image/ModelThumb").then(m=>({default:m.ModelThumb})));
const StudioPreview=lazy(()=>import("../../image/Studio3DViewer").then(m=>({default:m.Studio3DViewer})));

export function ModelToolsPanel({mode,workspace,project,call,canEdit,onChanged,initialAssetId,tools}:{mode:"mesh"|"texture"|"viewer";workspace:Workspace;project:Project;call:Call;canEdit:boolean;onChanged:()=>void;initialAssetId?:string;tools:readonly ThreeDTool[]}){

 const [assets,setAssets]=useState<Asset[]>([]),[source,setSource]=useState(initialAssetId??""),[texture,setTexture]=useState(""),[result,setResult]=useState<Asset>(),[scale,setScale]=useState("1"),[rotation,setRotation]=useState("0"),[center,setCenter]=useState(true),[cleanPreset,setCleanPreset]=useState<CleanMeshPreset>("low-15k"),[smoothSurface,setSmoothSurface]=useState(false),[cleanStats,setCleanStats]=useState<{before:MeshMetrics;after:MeshMetrics;quadCount:number}|null>(null),[busy,setBusy]=useState(""),[loading,setLoading]=useState(true),[retry,setRetry]=useState(0),[cursor,setCursor]=useState<string|null>(null),[previewStatus,setPreviewStatus]=useState<"loading"|"ready"|"failed">("loading"),[activeShading,setActiveShading]=useState<StudioShading>("textured"),[savedNotice,setSavedNotice]=useState("");

 const working=useRef(false),loadingMoreRef=useRef(false),mounted=useRef(true),preview=useRef<OrbitPreviewHandle>(null);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const [loadingMore,setLoadingMore]=useState(false),[moreError,setMoreError]=useState("");
 const {fail,clear,card}=useActionProblem(),uploadAgain=useLatest(upload),applyAgain=useLatest(apply),viewAgain=useLatest(continueFromView),quadsAgain=useLatest(downloadQuads);
 const onPreviewStatus=useCallback((status:"loading"|"ready"|"failed")=>setPreviewStatus(status),[]);
 useEffect(()=>{if(!initialAssetId)return;setPreviewStatus("loading");setSource(initialAssetId);setResult(undefined);setCleanStats(null);setSavedNotice("");},[initialAssetId]);

 useEffect(()=>{let live=true;setLoading(true);void composerAssets(call,workspace.id,project.id,[source,texture].filter(Boolean)).then(page=>{if(live){setAssets(old=>[...new Map([...old,...page.items].map(a=>[a.id,a])).values()]);setCursor(page.nextCursor);}}).catch(e=>{if(live)fail("Your files were not loaded",(e as Error).message,()=>{clear();setRetry(n=>n+1);});}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[workspace.id,project.id,call,retry]);

 const models=assets.filter(a=>a.media_type==="model3d"&&a.content_type==="model/gltf-binary"),images=assets.filter(a=>a.media_type==="image"&&a.content_type.startsWith("image/")),selected=models.find(a=>a.id===source),image=images.find(a=>a.id===texture),shown=result??selected;

 const valid=Number.isFinite(Number(scale))&&Number(scale)>=0.01&&Number(scale)<=100&&rotation.trim()!==""&&Number.isFinite(Number(rotation))&&Math.abs(Number(rotation))<=360;

 async function more(){if(!cursor||loadingMoreRef.current)return;loadingMoreRef.current=true;setLoadingMore(true);setMoreError("");try{const page=await call<{items:Asset[];nextCursor:string|null}>(workspacePath(workspace.id,`assets?projectId=${encodeURIComponent(project.id)}&cursor=${encodeURIComponent(cursor)}`));if(mounted.current){setAssets(old=>[...new Map([...old,...page.items].map(a=>[a.id,a])).values()]);setCursor(page.nextCursor);}}catch{if(mounted.current)setMoreError("Could not load more files. Try again.");}finally{loadingMoreRef.current=false;if(mounted.current)setLoadingMore(false);}}

 async function upload(file:File|null,kind:"model3d"|"image"){

  if(!file||working.current||!canEdit)return;working.current=true;setBusy("Saving input to Library");clear();

  try{if(kind==="model3d"&&(!/\.glb$/i.test(file.name)||file.size>64*1024*1024))throw new Error("Choose a self-contained GLB smaller than 64 MB.");const a=await uploadAsset(call,workspace.id,project.id,kind==="model3d"?new File([file],file.name,{type:"model/gltf-binary"}):file,{kind});if(mounted.current){setAssets(old=>[a,...old]);if(kind==="model3d"){setPreviewStatus("loading");setSource(a.id);setResult(undefined);}else setTexture(a.id);onChanged();}}catch(e){if(mounted.current)fail("The file was not added",(e as Error).message,()=>void uploadAgain(file,kind));}finally{working.current=false;if(mounted.current)setBusy("");}

 }

 async function apply(){

  if(working.current||!canEdit||!selected||!valid||mode==="texture"&&!image)return;working.current=true;setBusy("Reading model");clear();

  try{if(Number(selected.bytes)>64*1024*1024)throw new Error("Choose a GLB smaller than 64 MB.");if(image&&Number(image.bytes)>20*1024*1024)throw new Error("Choose a texture smaller than 20 MB.");const response=await fetch(assetUrl(workspace.id,selected.id));if(!response.ok)throw new Error("The source model could not be read.");const bytes=new Uint8Array(await response.arrayBuffer());
    let blob:Blob;
    if(mode==="mesh"&&(cleanPreset!=="none"||smoothSurface)){
     setBusy("Cleaning geometry and unwrapping UVs");
     const {cleanGlb}=await import("./mesh-pipeline");
     const res=await cleanGlb(bytes,{preset:cleanPreset,smooth:smoothSurface,unwrapUvs:cleanPreset!=="none",creaseAngle:45,transform:{scale:Number(scale),rotation:Number(rotation),center}});
     if(mounted.current)setCleanStats({before:res.before,after:res.after,quadCount:res.quadCount});
     blob=new Blob([new Uint8Array(res.bytes)],{type:"model/gltf-binary"});
    }else{
     const {editGlb}=await import("./model-tools");
     blob=await editGlb(bytes,mode==="texture"?{scale:1,rotation:0,center:false}:{scale:Number(scale),rotation:Number(rotation),center},mode==="texture"?assetUrl(workspace.id,image!.id):undefined,stage=>{if(mounted.current)setBusy(stage);});
     if(mounted.current&&mode==="mesh")setCleanStats(null);
    }

   if(!mounted.current)return;if(blob.size>64*1024*1024)throw new Error("The edited model exceeds 64 MB. Use a smaller model or texture.");setBusy("Saving result to Library");const saved=await uploadAsset(call,workspace.id,project.id,new File([blob],`${selected.name.replace(/\.glb$/i,"")}-${mode==="texture"?"textured":"edited"}.glb`,{type:"model/gltf-binary"}),{kind:"model3d",parentId:selected.id});if(mounted.current){setResult(saved);setAssets(old=>[saved,...old]);onChanged();}

  }catch(e){if(mounted.current)fail(mode==="texture"?"The texture was not applied":"The mesh copy was not saved",(e as Error).message,()=>void applyAgain());}finally{working.current=false;if(mounted.current)setBusy("");}

 }

 async function continueFromView(target:"edit"|"image"|"save"){
  const active=shown;if(working.current||!canEdit||!active||previewStatus!=="ready")return;working.current=true;clear();setSavedNotice("");
  try{
   const blob=await preview.current?.capturePng();if(!blob)throw new Error("The camera view is not ready yet.");setBusy("Saving camera view to Library");
   const name=active.name.replace(/\.glb$/i,"").replace(/[^a-z0-9._-]+/gi,"-").replace(/^-+|-+$/g,"")||"3d-model";
   const suffix=activeShading==="textured"?"view":activeShading;
   const saved=await uploadAsset(call,workspace.id,project.id,new File([blob],`${name}-${suffix}.png`,{type:"image/png"}),{kind:"image",parentId:active.id});onChanged();
   if(target==="save"){
    if(mounted.current)setSavedNotice(`Saved ${activeShading==="textured"?"camera view":`${activeShading} pass`} to Library`);
    return;
   }
   location.hash=threeDContinuationHash(target,saved.id);
  }catch(e){if(mounted.current)fail("The view was not saved",(e as Error).message,()=>void viewAgain(target));}finally{working.current=false;if(mounted.current)setBusy("");}
 }

 async function downloadQuads(model:Asset){
  clear();
  try{const m=await import("../../image/mesh-export");await m.downloadMesh(assetUrl(workspace.id,model.id),"obj-quads",model.name);}
  catch(e){if(mounted.current)fail("The quad file was not made",(e as Error).message,()=>void quadsAgain(model));}
 }

 return <Page fill><Split><Panel footer={mode!=="viewer"?<GenerateButton label={mode==="texture"?"Apply texture":"Save mesh copy"} busy={!!busy} disabled={!!busy||!canEdit||!selected||!valid||mode==="texture"&&!image} disabledReason={!selected?"Choose a GLB model":!valid?"Check scale and rotation":mode==="texture"&&!image?"Choose a texture image":undefined} onClick={()=>void apply()}/>:undefined}>

  <WorkflowDescription title={mode==="texture"?"Textures":mode==="mesh"?"Mesh tools":"3D viewer"}><Meta>{mode==="texture"?"Uses the model’s existing UV coordinates. No UV unwrapping, texture generation or material baking. Static GLB only; rigged and animated models are unsupported.":mode==="mesh"?"Cleans topology, decimates with feature-edge preservation, unwraps clean UVs, and transforms a static GLB copy.":"Orbit the actual Library model. No node editor or generation starts here."}</Meta></WorkflowDescription>

  <UploadSlot label="GLB model" hint={selected?.name??"Self-contained static GLB · up to 64 MB"} accept=".glb,model/gltf-binary" disabled={!!busy||!canEdit} onFile={f=>void upload(f,"model3d")}/>

  <LibraryChoice chosen={!!selected} value={source} disabled={!!busy} options={models.map(a=>({value:a.id,label:a.name,icon:<Suspense fallback={null}><ThumbPreview url={assetUrl(workspace.id,a.id)} alt={a.name} interactive={false}/></Suspense>}))} onChange={id=>{setPreviewStatus("loading");setSource(id);setResult(undefined);setCleanStats(null);setSavedNotice("");}}/>

  {loading&&<ShimmerText>Reading Library</ShimmerText>}{cursor&&<Button variant="ghost" disabled={loadingMore} onClick={()=>void more()}>{loadingMore?"Loading…":"More Library assets"}</Button>}

  {mode==="texture"?<><TeamMediaInput projectId={project.id} onLoadMore={cursor?()=>void more():undefined} loadingMore={loadingMore} loadMoreError={moreError} label="Base-color texture" type="image" hint="Applied to existing UVs" accept="image/png,image/jpeg,image/webp" file={null} selected={image} options={images} disabled={!!busy||!canEdit} canUpload={canEdit} workspace={workspace.id} onFile={f=>void upload(f,"image")} onSelect={setTexture} onUpload={()=>{}}/></>:mode==="mesh"?<><PanelSection label="Clean geometry & UVs"><InlineSelect label="Clean geometry & UVs" value={cleanPreset} disabled={!!busy} options={[{value:"low-5k",label:"Low-Poly 5K + Clean UVs"},{value:"low-15k",label:"Clean 15K + Clean UVs"},{value:"clean-40k",label:"Clean 40K + Clean UVs"},{value:"uv-only",label:"Clean UVs only"},{value:"none",label:"Transform only (keep original geometry)"}]} onChange={setCleanPreset}/><Checkbox checked={smoothSurface} disabled={!!busy} onChange={setSmoothSurface}>Smooth noisy surfaces</Checkbox>{cleanStats&&<Meta>{cleanStats.before.triangles.toLocaleString()} → {cleanStats.after.triangles.toLocaleString()} tris · {cleanStats.quadCount.toLocaleString()} quads · UV overlap {Math.round(cleanStats.after.uvOverlapRate*100)}%</Meta>}</PanelSection><TextField label="Scale multiplier" type="number" value={scale} min={0.01} max={100} disabled={!!busy} onChange={setScale}/><TextField label="Y rotation (degrees)" type="number" value={rotation} min={-360} max={360} disabled={!!busy} onChange={setRotation}/><Checkbox checked={center} disabled={!!busy} onChange={setCenter}>Center at origin</Checkbox></>:null}

  {mode==="viewer"&&shown&&<PanelSection label="Continue with"><Toolbar>
    <Button variant="secondary" disabled={previewStatus!=="ready"||!!busy} onClick={()=>void continueFromView("save")}>Save view</Button>
    <Button variant="secondary" disabled={previewStatus!=="ready"||!!busy} onClick={()=>void continueFromView("edit")}>Image edit</Button>
    {tools.includes("image")&&<Button variant="secondary" disabled={previewStatus!=="ready"||!!busy} onClick={()=>void continueFromView("image")}>Image to 3D</Button>}
    {tools.includes("texture")&&<Button variant="ghost" disabled={!!busy} onClick={()=>{location.hash=threeDContinuationHash("texture",shown.id);}}>Textures</Button>}
    {tools.includes("mesh")&&<Button variant="ghost" disabled={!!busy} onClick={()=>{location.hash=threeDContinuationHash("mesh",shown.id);}}>Mesh tools</Button>}
  </Toolbar>{savedNotice&&<Meta>{savedNotice}</Meta>}</PanelSection>}

  {card()}

 </Panel><Canvas toolbarStart={shown?<Meta>{result?"Saved result":"Source preview"} · {shown.name}</Meta>:undefined} footer={shown?<Toolbar><LinkButton variant="secondary" href={assetUrl(workspace.id,shown.id,true)}>Download GLB</LinkButton><Button variant="secondary" disabled={!!busy} onClick={()=>void downloadQuads(shown)}>Download Quad OBJ</Button></Toolbar>:undefined}>{busy?<EmptyState stage title={busy} icon={<SparkleLoader label={busy}/>} text="Working locally; progress follows the actual processing stage."/>:shown?<Suspense fallback={<SparkleLoader label="Loading 3D viewer"/>}><StudioPreview ref={preview} key={shown.id} url={assetUrl(workspace.id,shown.id)} size="stage" onStatusChange={onPreviewStatus} onShadingChange={setActiveShading}/></Suspense>:<EmptyState stage title="Your 3D model appears here" text="Choose a GLB from Library or upload one to preview it."/>}</Canvas></Split></Page>;

}

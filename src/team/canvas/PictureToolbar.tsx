/** The one picked picture's own tools, floating over it (rule 81). Viewers get only what reads it. */
import type {ReactNode} from "react";
import {Gem,Grid2x2,Layers,LayoutPanelLeft,Maximize2,Repeat,Scissors,Trash2,Download} from "lucide-react";
import {Button,IconButton,MenuButton,PillMenu,WorkbenchFloat,WorkbenchToolbar} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {MESH_FORMATS,type MeshFormat} from "../../image/mesh-export";
import type {useSheetSource} from "../../image/useSheetSource";
import type {Call,Worker} from "../api";
import type {MediaItem} from "./board";
import {ClipFrameButtons} from "./ClipFrameButtons";
import {pictureMenu} from "./picture-menu";
import type {useCanvasActions} from "./useCanvasActions";
import type {Say} from "./CanvasProblems";

export function PictureToolbar({at,pic,workspaceId,call,src,pixels,ready,workers,actions,canEdit,sheetSource,say,more,onDetails,onSaveMaterial,onRebuild,onDelete,onEdit}:{
  at:{x:number;y:number;below:boolean};pic:MediaItem;workspaceId:string;call:Call;src:string;pixels:Parameters<typeof pictureMenu>[0]["pixels"];ready:readonly CapabilityManifestV2[];workers:Worker[];
  actions:ReturnType<typeof useCanvasActions>;canEdit:boolean;sheetSource:ReturnType<typeof useSheetSource>;say:Say;/** The … button. */more:ReactNode;
  onDetails:()=>void;onSaveMaterial:()=>void;onRebuild:()=>void;onDelete:()=>void;onEdit:()=>void;
}){
  const menu=pictureMenu({call,workspace:workspaceId,pic,src,pixels,ready,workers,actions,canEdit,onError:message=>say(message,"The picture tool did not finish")});
  return <WorkbenchFloat x={at.x} y={at.y} below={at.below}><WorkbenchToolbar label="Picture tools">
    {/* Details first, Edit last (user 2026-12-14): Details opens the full view with how it was made beside it;
        a 3D card's details stay in the small dialog (its full view is the 3D viewer). */}
    <Button variant="ghost" onClick={onDetails}>Details</Button>
    {pic.kind==="model"?<>
      <PillMenu label="Download" name="Download as" align="left" items={MESH_FORMATS.map(f=>({id:f.id,label:f.label}))}
        onPick={id=>{const download=()=>import("../../image/mesh-export").then(m=>m.downloadMesh(src,id as MeshFormat,pic.name??"model"));void download().catch(e=>say((e as Error).message,"The 3D file was not downloaded",download));}}/>
      {canEdit&&<PillMenu label="Render pass" name="Render pass" align="left" items={[
        {id:"depth",label:"Z-Depth"},{id:"normal",label:"World normals"},{id:"edges",label:"Crease edges"},
        {id:"all",label:"All 3 passes"},{id:"ortho-sheet",label:"Ortho sheet (4 views)"},
      ]} onPick={id=>void actions.export3dPasses(pic,id as "depth"|"normal"|"edges"|"all"|"ortho-sheet")}/>}
      {canEdit&&<PillMenu label="Clean 3D" name="Clean 3D" align="left" items={[
        {id:"low-15k",label:"Clean 15K + Clean UVs"},{id:"clean-40k",label:"Clean 40K + Clean UVs"},{id:"uv-only",label:"Clean UVs only"},
      ]} onPick={id=>void actions.clean3dCard(pic,id as "low-15k"|"clean-40k"|"uv-only")}/>}
    </>
    :<MenuButton label="Download" icon={<Download size={16}/>} align="left" items={menu.downloads}/>}
    {menu.upscales.length>1?<MenuButton label="Upscale" icon={<Maximize2 size={16}/>} align="left" items={menu.upscales}/>
      :menu.upscales[0]&&<IconButton data-once label={menu.singleLabel} onClick={menu.upscales[0].onSelect}><Maximize2 size={16}/></IconButton>}
    {canEdit&&pic.kind==="image"&&actions.pictureModel("cutout",[pic])&&<IconButton data-once label="Remove background" onClick={()=>void actions.runPicture("cutout",pic,[pic],"Cut out")}><Scissors size={16}/></IconButton>}
    {canEdit&&pic.kind==="image"&&actions.canDecompose&&<IconButton data-once label="Decompose into layers" onClick={()=>void actions.decomposePicture(pic)}><Layers size={16}/></IconButton>}
    {canEdit&&pic.kind==="image"&&actions.pictureModel("sheet",[pic])&&<IconButton data-once label="Character sheet (mid-grey)" onClick={()=>void sheetSource.decide([pic.assetId],pic.runId?[pic.assetId]:[]).then(source=>{if(source==="redraw")void actions.runPicture("sheet",pic,[pic],"Character sheet");else if(source==="keep")void actions.photoSheet(pic,[pic]);})}><LayoutPanelLeft size={16}/></IconButton>}
    {canEdit&&pic.kind==="video"&&<ClipFrameButtons clip={pic} onSave={actions.saveFrame} onRender={actions.renderFrame}/>}
    {canEdit&&pic.kind==="image"&&<IconButton data-once label="Make seamless tile" onClick={()=>void actions.makeTileable(pic)}><Grid2x2 size={16}/></IconButton>}
    {canEdit&&pic.kind==="image"&&<IconButton label="Save as material" onClick={onSaveMaterial}><Gem size={16}/></IconButton>}
    {canEdit&&(pic.runId&&!pic.runId.startsWith("frame-")&&!pic.runId.startsWith("render-")||pic.kind==="image")&&<IconButton label="Rebuild block" onClick={onRebuild}><Repeat size={16}/></IconButton>}
    {canEdit&&<IconButton label="Delete" onClick={onDelete}><Trash2 size={16}/></IconButton>}
    {canEdit&&more}
    {canEdit&&pic.kind==="image"&&<Button variant="ghost" onClick={onEdit}>Edit</Button>}
  </WorkbenchToolbar></WorkbenchFloat>;
}

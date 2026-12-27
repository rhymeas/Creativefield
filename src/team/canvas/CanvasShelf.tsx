/** The board's bottom-left shelf (user 2026-12-09): the material tray and the person's quick-access boxes, every one
 *  folded until clicked, and the + that makes a new box. Boxes hold any pictures and clips of the workspace; a tile
 *  dragged onto the board is placed there, and onto a part of a picture it is a material drop like any Library picture. */
import {useState} from "react";
import {ProblemCard} from "../../ds/problem-card";
import {plainProblem} from "../problems";
import {MaterialTray,TrayShelf,type MaterialTile} from "../../ds";
import type {QuickBox} from "../boxes";
import {MATERIAL_TRAY} from "./shelf";

type Read={/** The list could not be read: say so, never "none". */failed?:string;reload?:()=>unknown};
type Materials=Read&{tiles:MaterialTile[];saving?:number;fresh?:string;rename:(id:string,name:string)=>void;move:(ids:string[],folder:string|null)=>void;reorder:(ids:string[])=>void;remove:(id:string)=>void};
type Boxes=Read&{boxes:QuickBox[];fresh?:string;tiles:(box:QuickBox)=>MaterialTile[];create:(name:string)=>Promise<string|undefined>;rename:(id:string,name:string)=>void;
  remove:(id:string)=>void;add:(id:string,assetId:string)=>Promise<void>;take:(id:string,assetId:string)=>void};

/** "Box 1", "Box 2"…: the first number no box is called yet. */
export function nextBoxName(names:readonly string[]){let n=1;while(names.includes(`Box ${n}`))n++;return `Box ${n}`;}

export function CanvasShelf({materials,boxes,canEdit,receiving,onSaveMaterial,onMaterialFiles,onBoxFiles}:{
  materials:Materials;boxes:Boxes;canEdit:boolean;
  /** The tray a picture carried on the board is near (shelf.ts trayAt). */receiving?:string|null;
  /** A Library picture or desktop picture let go on the material tray: name it, then save it. */onSaveMaterial?:(assetId:string)=>void;onMaterialFiles?:(files:File[])=>void;
  /** Desktop files let go on a box: uploaded into the project, then put in the box. */onBoxFiles?:(boxId:string,files:File[])=>void;
}){
  const [named,setNamed]=useState<string>();
  const failed=materials.failed||boxes.failed;
  return <>{failed&&<ProblemCard tone="needs" title={materials.failed?"Your materials could not be read":"Your boxes could not be read"} text={plainProblem(failed).text} details={plainProblem(failed).details}
      action={{label:"Try again",onClick:()=>{materials.reload?.();return boxes.reload?.();}}}/>}<TrayShelf onCreate={canEdit?async()=>{const id=await boxes.create(nextBoxName(boxes.boxes.map(b=>b.name)));if(id)setNamed(id);}:undefined}>
    <MaterialTray trayId={MATERIAL_TRAY} items={materials.tiles} onRename={canEdit?materials.rename:undefined} onMove={canEdit?materials.move:undefined} onReorder={canEdit?materials.reorder:undefined} onRemove={canEdit?materials.remove:undefined}
      saving={materials.saving} fresh={materials.fresh} receiving={receiving===MATERIAL_TRAY}
      onDropAsset={canEdit?onSaveMaterial:undefined} onDropFiles={canEdit?onMaterialFiles:undefined}/>
    {boxes.boxes.map(box=><MaterialTray key={box.id} trayId={box.id} label={box.name} keepEmpty clips nameFirst={box.id===named} dropLabel={`Drop to keep in ${box.name}`}
      items={boxes.tiles(box)} fresh={boxes.fresh} receiving={receiving===box.id}
      onRemove={canEdit?assetId=>boxes.take(box.id,assetId):undefined}
      onRenameTray={canEdit?name=>{setNamed(undefined);boxes.rename(box.id,name);}:undefined} onDeleteTray={canEdit?()=>boxes.remove(box.id):undefined}
      onDropAsset={canEdit?assetId=>void boxes.add(box.id,assetId):undefined} onDropFiles={canEdit&&onBoxFiles?files=>onBoxFiles(box.id,files):undefined}/>)}
  </TrayShelf></>;
}

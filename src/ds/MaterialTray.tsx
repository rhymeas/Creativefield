/** Saved materials as a row of small tiles (rule 81, the material library): drag a tile onto a part of a picture and
 *  only that part takes the material. Drop a picture (from the board, the Library or the desktop) on the tray to save it
 *  as a material: while it is saved a small stack of tiles moves in its place, then the new tile pops in.
 *  Shown only when there are materials, one is being saved, or a picture is being carried (rule 26). */
import {useState,type DragEvent} from "react";
import {Meta} from "./components";

export type MaterialTile={id:string;name:string;src:string;/** What a drop target reads (a Library picture's drag data). */dragData:string};
export function MaterialTray({items,label="Materials",saving=0,receiving=false,fresh,onDropAsset,onDropFiles}:{
  items:readonly MaterialTile[];label?:string;
  /** Materials being saved right now: one moving stack each. */saving?:number;
  /** A picture is being carried on the board: the tray shows itself as a place to drop it. */receiving?:boolean;
  /** The id of a tile that just arrived: it pops in. */fresh?:string;
  /** A Library picture (its asset id) or files from the desktop dropped on the tray. */onDropAsset?:(assetId:string)=>void;onDropFiles?:(files:File[])=>void;
}){
  const [over,setOver]=useState(false);
  const accepts=!!(onDropAsset||onDropFiles);
  if(!items.length&&!saving&&!receiving&&!over)return null;
  const dragOver=(event:DragEvent<HTMLDivElement>)=>{if(!accepts)return;event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect="copy";setOver(true);};
  const drop=(event:DragEvent<HTMLDivElement>)=>{
    if(!accepts)return;event.preventDefault();event.stopPropagation();setOver(false);
    const files=[...event.dataTransfer.files].filter(file=>file.type.startsWith("image/"));if(files.length){onDropFiles?.(files);return;}
    try{const data=JSON.parse(event.dataTransfer.getData("application/json")||"null");if(data?.type==="asset"&&typeof data.value==="string")onDropAsset?.(data.value);}catch{/* not a picture */}
  };
  return <div className="ds-mtray" role="list" aria-label={label} data-receiving={receiving||over||undefined}
    onDragOver={dragOver} onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setOver(false);}} onDrop={drop}>
    <Meta>{receiving||over?"Drop to save as a material":label}</Meta>
    {Array.from({length:saving},(_,i)=><div key={`saving-${i}`} role="listitem" className="ds-mtray__tile ds-mtray__stack" aria-label="Saving a material"><span/><span/><span/></div>)}
    {items.map(item=><div key={item.id} role="listitem" className="ds-mtray__tile" data-fresh={item.id===fresh||undefined} title={item.name} aria-label={`${item.name}: drag onto a part`} draggable
      onDragStart={event=>{event.dataTransfer.setData("application/json",item.dragData);event.dataTransfer.effectAllowed="copy";}}>
      <img src={item.src} alt="" draggable={false} decoding="async"/></div>)}
  </div>;
}

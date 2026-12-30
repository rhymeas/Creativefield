import {startTilePreview} from "../image/drop-preview";
/** Saved materials as a row of small tiles (rule 81, the material library): drag a tile onto a part of a picture and
 *  only that part takes the material. Drop a picture (from the board, the Library or the desktop) on the tray to save it
 *  as a material: while it is saved a small stack of tiles moves in its place, then the new tile pops in.
 *  Materials can be named and kept in folders (2026-12-02): right-click a tile to rename it or move it; Shift-click
 *  several and Group puts them in a new folder, named in place. A folder is a tile that opens; the back chip closes it.
 *  A tile shows the material's extracted swatch once it is made (`swatch`), the saved picture until then.
 *  Tiles are put in order by dragging them along the tray (a line shows where one lands), and into a folder by dropping
 *  them on it (2026-12-02); the tray's own tiles are never saved again as new materials.
 *  Shown only when there are materials, one is being saved, or a picture is being carried (rule 26).
 *  The same tray is a quick-access box (`TrayShelf`, boxes the person makes): any pictures and clips, renamed or
 *  deleted from a right-click on its name. A tray is a row of tiles after its name; a click on the name folds it to
 *  the name and its count and opens it again (user 2026-12-11), kept on this computer (`cf.foldedTrays`). */
import {useState,type DragEvent,type MouseEvent,type ReactNode} from "react";
import {ChevronLeft,Folder,Plus,X} from "lucide-react";
import {ContextMenu,IconButton,MediaViewer,Meta,Tooltip} from "./components";
import {RenameInput} from "./Rename";

export type MaterialTile={id:string;name:string;src:string;/** Full-resolution image URL for the full-view modal. */fullSrc?:string;/** What a drop target reads (a Library picture's drag data). */dragData:string;
  /** The folder it is kept in. */folder?:string|null;/** Its extracted swatch is still being made. */extracting?:boolean;
  /** A clip: the tile shows its first frame and the viewer plays it. */video?:boolean};
const Thumb=({tile}:{tile:Pick<MaterialTile,"src"|"video">})=>tile.video?<video src={tile.src} muted playsInline preload="metadata" draggable={false}/>:<img src={tile.src} alt="" draggable={false} decoding="async"/>;

/** What the tray shows: inside a folder its tiles; otherwise the folders (a stack of up to three of their pictures and
 *  a count) and the loose tiles. */
export function trayView(items:readonly MaterialTile[],openFolder:string|null){
  if(openFolder!==null)return {folders:[],tiles:items.filter(item=>item.folder===openFolder)};
  const folders=new Map<string,{name:string;count:number;srcs:string[]}>();
  for(const item of items)if(item.folder){const known=folders.get(item.folder);if(known){known.count++;if(known.srcs.length<3)known.srcs.push(item.src);}else folders.set(item.folder,{name:item.folder,count:1,srcs:[item.src]});}
  return {folders:[...folders.values()].sort((a,b)=>a.name.localeCompare(b.name)),tiles:items.filter(item=>!item.folder)};
}

/** The ids in their new order when `moving` is let go before (or after) `target`. */
export function reorderIds(ids:readonly string[],moving:string,target:string,after:boolean):string[]{
  if(moving===target||!ids.includes(moving)||!ids.includes(target))return [...ids];
  const rest=ids.filter(id=>id!==moving),at=rest.indexOf(target)+(after?1:0);
  return [...rest.slice(0,at),moving,...rest.slice(at)];
}

/** The trays folded on this computer, by tray id (or name). */
const FOLDED_KEY="cf.foldedTrays";
export function foldedTrays():Set<string>{
  try{const list=JSON.parse(localStorage.getItem(FOLDED_KEY)??"[]");return new Set(Array.isArray(list)?list.filter((k):k is string=>typeof k==="string"):[]);}catch{return new Set();}
}
export function rememberFold(key:string,folded:boolean){
  try{const set=foldedTrays();if(folded)set.add(key);else set.delete(key);localStorage.setItem(FOLDED_KEY,JSON.stringify([...set]));}catch{/* no storage: folded for this visit only */}
}

type Menu={x:number;y:number;ids:string[]};
/** Where a tile carried along the tray would land: before or after a tile, or into a folder. */
type Landing={tile:string;after:boolean}|{folder:string};
type Naming={kind:"material";id:string}|{kind:"folder";ids:string[]}|{kind:"rename-folder";folder:string}|{kind:"tray"};

export function MaterialTray({items,label="Materials",trayId,keepEmpty=false,dropLabel="Drop to save as a material",nameFirst=false,clips=false,saving=0,receiving=false,fresh,onDropAsset,onDropFiles,onRename,onMove,onReorder,onRemove,onRenameTray,onDeleteTray}:{
  items:readonly MaterialTile[];label?:string;
  /** Which tray this is (`data-tray`), so a board can tell where a carried picture was let go. */trayId?:string;
  /** Shown even with nothing in it (a box the person made). */keepEmpty?:boolean;
  /** What it says while something is carried onto it. */dropLabel?:string;/** Starts with its name field open (a box just made). */nameFirst?:boolean;/** Takes clips from the desktop as well as pictures. */clips?:boolean;
  /** Rename or delete the tray itself (a box), from a right-click on its name. */onRenameTray?:(name:string)=>void;onDeleteTray?:()=>void;
  /** Materials being saved right now: one moving stack each. */saving?:number;
  /** A picture is being carried on the board: the tray shows itself as a place to drop it. */receiving?:boolean;
  /** The id of a tile that just arrived: it pops in. */fresh?:string;
  /** A Library picture (its asset id) or files from the desktop dropped on the tray. */onDropAsset?:(assetId:string)=>void;onDropFiles?:(files:File[])=>void;
  /** Rename a material (rule 84). */onRename?:(id:string,name:string)=>void;
  /** Put materials in a folder, or take them out (null). */onMove?:(ids:string[],folder:string|null)=>void;
  /** The tiles shown, in the order they were dragged into. */onReorder?:(ids:string[])=>void;
  /** Remove a saved material from the tray. */onRemove?:(id:string)=>void;
}){
  const [over,setOver]=useState(false),[open,setOpen]=useState<string|null>(null),[picked,setPicked]=useState<string[]>([]);
  const [menu,setMenu]=useState<Menu|null>(null),[naming,setNaming]=useState<Naming|null>(nameFirst?{kind:"tray"}:null),[viewing,setViewing]=useState<MaterialTile|null>(null);
  const [trayMenu,setTrayMenu]=useState<{x:number;y:number}|null>(null);
  const foldKey=trayId??label,[folded,setFolded]=useState(()=>foldedTrays().has(foldKey));
  const fold=()=>setFolded(was=>{rememberFold(foldKey,!was);return !was;});
  /* A tile of this tray being carried, and where it would land. */
  const [carried,setCarried]=useState<string|null>(null),[landing,setLanding]=useState<Landing|null>(null);
  const accepts=!!(onDropAsset||onDropFiles);
  if(!items.length&&!saving&&!receiving&&!over&&!keepEmpty&&!naming)return null;
  const view=trayView(items,open&&items.some(item=>item.folder===open)?open:null),inFolder=view.folders.length===0&&open!==null&&items.some(item=>item.folder===open);
  const folderNames=[...new Set(items.map(item=>item.folder).filter((f):f is string=>!!f))].sort();
  const dragOver=(event:DragEvent<HTMLDivElement>)=>{
    if(carried){event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect="move";setLanding(null);return;}
    if(!accepts)return;event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect="copy";setOver(true);};
  const drop=(event:DragEvent<HTMLDivElement>)=>{
    if(carried){event.preventDefault();event.stopPropagation();const moving=carried,to=landing;setCarried(null);setLanding(null);
      if(to&&"folder" in to)onMove?.([moving],to.folder);
      else if(to)onReorder?.(reorderIds(view.tiles.map(item=>item.id),moving,to.tile,to.after));
      return;}
    if(!accepts)return;event.preventDefault();event.stopPropagation();setOver(false);
    const files=[...event.dataTransfer.files].filter(file=>file.type.startsWith("image/")||(clips&&file.type.startsWith("video/")));if(files.length){onDropFiles?.(files);return;}
    try{const data=JSON.parse(event.dataTransfer.getData("application/json")||"null");if(data?.type==="asset"&&typeof data.value==="string")onDropAsset?.(data.value);}catch{/* not a picture */}
  };
  const editable=!!(onRename||onMove);
  const pick=(event:MouseEvent,item:MaterialTile)=>{if(event.shiftKey&&editable){event.preventDefault();setPicked(list=>list.includes(item.id)?list.filter(x=>x!==item.id):[...list,item.id]);return;}setPicked([]);setViewing(item);};
  const openMenu=(event:MouseEvent,id:string)=>{if(!editable)return;event.preventDefault();const ids=picked.includes(id)?picked:[id];setPicked(ids);setMenu({x:event.clientX,y:event.clientY,ids});};
  const menuItems=(ids:string[])=>{
    const one=ids.length===1?items.find(item=>item.id===ids[0]):undefined,foldered=ids.some(id=>items.find(item=>item.id===id)?.folder);
    return [
      ...(one&&onRename?[{id:"rename",label:"Rename",onSelect:()=>setNaming({kind:"material",id:one.id})}]:[]),
      ...(onMove?[{id:"group",label:ids.length>1?"Group into a new folder":"Move to a new folder",onSelect:()=>setNaming({kind:"folder",ids})}]:[]),
      ...(onMove?folderNames.filter(name=>!ids.every(id=>items.find(item=>item.id===id)?.folder===name)).map(name=>({id:`to-${name}`,label:`Move to ${name}`,onSelect:()=>{onMove(ids,name);setPicked([]);}})):[]),
      ...(onMove&&foldered?[{id:"out",label:"Take out of the folder",onSelect:()=>{onMove(ids,null);setPicked([]);}}]:[]),
    ];
  };
  const named=(value:string|null)=>{
    const current=naming;setNaming(null);if(!current||!value)return;
    if(current.kind==="tray")onRenameTray?.(value);
    else if(current.kind==="material")onRename?.(current.id,value);
    else if(current.kind==="folder"){onMove?.(current.ids,value);setPicked([]);setOpen(null);}
    else{onMove?.(items.filter(item=>item.folder===current.folder).map(item=>item.id),value);setOpen(value);}
  };
  /** Over a tile or folder while one of this tray's tiles is carried: say where it would land. */
  const landOn=(event:DragEvent<HTMLElement>,to:Landing)=>{
    if(!carried||("tile" in to&&(to.tile===carried||!onReorder))||("folder" in to&&!onMove))return;
    event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect="move";
    setLanding(old=>old&&JSON.stringify(old)===JSON.stringify(to)?old:to);
  };
  const half=(event:DragEvent<HTMLElement>)=>{const r=event.currentTarget.getBoundingClientRect();return event.clientX>r.left+r.width/2;};
  const namingValue=naming?.kind==="material"?items.find(item=>item.id===naming.id)?.name??"":naming?.kind==="rename-folder"?naming.folder:naming?.kind==="tray"?label:"New folder";
  const trayItems=[...(onRenameTray?[{id:"rename-tray",label:"Rename box",onSelect:()=>setNaming({kind:"tray"})}]:[]),...(onDeleteTray?[{id:"delete-tray",label:"Delete box",danger:true,onSelect:onDeleteTray}]:[])];
  /* Its name folds and opens the tray; a box's name opens Rename and Delete on a right-click. */
  const head=<button type="button" className="ds-mtray__label" aria-expanded={!folded} title={folded?`Show ${label}`:`Fold ${label}`} onClick={fold}
    onContextMenu={event=>{if(!trayItems.length)return;event.preventDefault();setTrayMenu({x:event.clientX,y:event.clientY});}}>
    <Meta parts={receiving||over?[dropLabel]:[label,folded&&items.length>0&&String(items.length)]}/></button>;
  return <div className="ds-mtray" role="list" aria-label={label} data-tray={trayId} data-receiving={receiving||over||undefined}
    onDragOver={dragOver} onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setOver(false);}} onDrop={drop}>
    {naming?<span className="ds-mtray__name"><RenameInput value={namingValue} label={naming.kind==="material"?"Material name":naming.kind==="tray"?"Box name":"Folder name"} onDone={named}/></span>
      :inFolder?<button type="button" className="ds-mtray__back" onClick={()=>setOpen(null)} onDoubleClick={()=>onMove&&setNaming({kind:"rename-folder",folder:open!})} title="Back to all materials · double-click to rename the folder"><ChevronLeft size={12} aria-hidden/>{open}</button>
      :head}
    {!folded&&<>{Array.from({length:saving},(_,i)=><div key={`saving-${i}`} role="listitem" className="ds-mtray__tile ds-mtray__stack" aria-label="Saving a material"><span/><span/><span/></div>)}
    {/* A folder is a small stack of its own pictures; its name shows in a tag above on hover. */}
    {view.folders.map(folder=><Tooltip key={folder.name} above content={folder.name}><button type="button" role="listitem" className="ds-mtray__tile ds-mtray__folder" data-count={folder.srcs.length} aria-label={`Folder ${folder.name}, ${folder.count} materials`}
      data-landing={landing&&"folder" in landing&&landing.folder===folder.name?"into":undefined} onDragOver={event=>landOn(event,{folder:folder.name})}
      onClick={()=>{setOpen(folder.name);setPicked([]);}}>{folder.srcs.map((src,index)=><img key={index} src={src} alt="" draggable={false} decoding="async"/>)}<span className="ds-mtray__badge"><Folder size={10} aria-hidden/>{folder.count}</span></button></Tooltip>)}
    {view.tiles.map(item=><Tooltip key={item.id} above content={item.extracting?`${item.name} · making its swatch`:item.name}><div role="listitem" className="ds-mtray__tile" data-fresh={item.id===fresh||undefined} data-picked={picked.includes(item.id)||undefined} data-extracting={item.extracting||undefined}
      data-carried={carried===item.id||undefined} data-landing={landing&&"tile" in landing&&landing.tile===item.id?(landing.after?"after":"before"):undefined}
      aria-label={`${item.name}: click to preview, drag onto a part, or along the tray to move it`} draggable
      onClick={event=>pick(event,item)} onContextMenu={event=>openMenu(event,item.id)}
      onDragStart={event=>{event.dataTransfer.setData("application/json",item.dragData);event.dataTransfer.effectAllowed="copyMove";startTilePreview(item.video?undefined:item.src);setCarried(item.id);}}
      onDragEnd={()=>{startTilePreview();setCarried(null);setLanding(null);}} onDragOver={event=>landOn(event,{tile:item.id,after:half(event)})}>
      <Thumb tile={item}/>
      {onRemove&&<button type="button" className="ds-mtray__remove" draggable={false} aria-label={`Remove ${item.name} from ${label}`} title={`Remove ${item.name} from ${label}`} onMouseDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();onRemove(item.id);}}><X size={10} aria-hidden/></button>}</div></Tooltip>)}</>}
    {menu&&<ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.ids)} onClose={()=>setMenu(null)}/>}
    {trayMenu&&<ContextMenu x={trayMenu.x} y={trayMenu.y} items={trayItems} onClose={()=>setTrayMenu(null)}/>}
    {viewing&&<MediaViewer open src={viewing.fullSrc??viewing.src} name={viewing.name} mediaType={viewing.video?"video":"image"} onClose={()=>setViewing(null)}/>}
  </div>;
}

/** The trays in a board's corner (user 2026-12-09): the material tray, then the person's own boxes. Hovering the shelf
 *  (or reaching it with the keyboard) eases a small box with a + out above the first tray's title (user 2026-12-10); it makes a new box,
 *  named in place at once. Rows wrap upward when the trays are wide. */
export function TrayShelf({children,onCreate,createLabel="New box"}:{children:ReactNode;/** Makes a new box. */onCreate?:()=>void|Promise<unknown>;createLabel?:string}){
  const [busy,setBusy]=useState(false);
  return <div className="ds-mtray-shelf">{children}
    {onCreate&&<div className="ds-mtray-shelf__add"><IconButton label={createLabel} disabled={busy} onClick={()=>{setBusy(true);void Promise.resolve(onCreate()).finally(()=>setBusy(false));}}><Plus size={14} aria-hidden/></IconButton></div>}
  </div>;
}

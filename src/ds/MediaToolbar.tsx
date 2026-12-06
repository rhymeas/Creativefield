import type {ReactNode} from "react";
import {ArrowUpRight,Crop,Download,ImagePlus,LayoutGrid,MoreHorizontal,PenLine,Pencil,Repeat,Sparkles,Trash2,Video} from "lucide-react";
import {Button,ChoiceDialog,IconButton,MenuButton,type MediaToolSet} from "./components";

/* What can be done with one picture or clip, drawn once for every place that shows it: the full view (MediaViewer)
   and the Simple chat under each result (rule 80). The actions themselves come from the app once, through
   MediaEditProvider; whoever shows the row keeps its own busy state and closes or stays as it needs. */

export type MediaChooser="openIn"|"reference";
/** One entry of the "All actions" menu. */
export type MediaAction={id:string;label:string;icon?:ReactNode;onSelect:()=>void};

/** One row (rule 67): Recreate is the yellow call to action, then Edit, Open in and Download as quiet icons. Every
 *  other action (the owner's own `more`, Animate, Use as reference, Upscale) sits in one "All actions" menu; Delete is
 *  its own icon after Download, never in the menu. */
export function MediaToolbar({tools,mediaType,src,name,busy,recreate,more=[],onEdit,onRun,onChoose,onDelete}:{
  tools?:MediaToolSet;mediaType:"image"|"video";src:string;name:string;busy:boolean;
  recreate?:()=>Promise<void>|void;
  /** The owner's own actions, listed first in the menu. */
  more?:MediaAction[];
  /** Opens the picture in the editor (FotoField), when the app can edit. */
  onEdit?:()=>void;
  /** Runs one action; the owner shows busy and what happens next. */
  onRun:(run:()=>Promise<void>|void)=>void;
  /** Opens the list of places for "Open in" or "Use as reference in". */
  onChoose:(which:MediaChooser)=>void;
  /** Asks to delete (the owner confirms). */
  onDelete?:()=>void;
}){
  const menu:MediaAction[]=[
    ...more,
    ...(tools?.animate&&mediaType==="image"?[{id:"animate",label:"Animate",icon:<Video size={14}/>,onSelect:()=>onRun(tools.animate!)}]:[]),
    ...(tools?.reference?.length?[{id:"reference",label:"Use as reference",icon:<ImagePlus size={14}/>,onSelect:()=>tools.reference!.length===1?onRun(tools.reference![0].run):onChoose("reference")}]:[]),
    ...(tools?.upscale?[{id:"upscale",label:"Upscale",icon:<ArrowUpRight size={14}/>,onSelect:()=>onRun(tools.upscale!)}]:[]),
  ];
  /* Delete is never hidden under "All actions" (user 2026-12-05): its own icon after Edit and Download, confirmed by the owner. */
  return <>
    {recreate&&<Button variant="brand" disabled={busy} onClick={()=>onRun(recreate)}><Repeat size={14}/>Recreate</Button>}
    {onEdit&&<IconButton label="Edit" disabled={busy} onClick={onEdit}><Pencil size={14}/></IconButton>}
    {!!tools?.openIn?.length&&<IconButton label="Open in" disabled={busy} onClick={()=>onChoose("openIn")}><LayoutGrid size={14}/></IconButton>}
    <a className="ds-iconbtn" href={tools?.downloadHref??src} download={name} aria-label="Download" title="Download"><Download size={14}/></a>
    {onDelete&&<IconButton label="Delete" disabled={busy} onClick={onDelete}><Trash2 size={14}/></IconButton>}
    {!!menu.length&&<MenuButton label="All actions" icon={<MoreHorizontal size={14}/>} items={menu.map(item=>({...item,disabled:busy,onSelect:()=>item.onSelect()}))}/>}
  </>;
}

/** The places a picture can go ("Open in", "Use as reference in"), as the one choice dialog. */
export function MediaToolChooser({tools,which,onRun,onClose}:{tools?:MediaToolSet;which:MediaChooser|null;onRun:(run:()=>Promise<void>|void)=>void;onClose:()=>void}){
  if(!which||!tools)return null;
  return <ChoiceDialog open title={which==="openIn"?"Open in":"Use as reference in"} options={(tools[which]??[]).map(choice=>({value:choice.id,label:choice.label,note:choice.note,icon:choice.icon}))}
    onPick={id=>{const choice=tools[which]?.find(item=>item.id===id);onClose();if(choice)onRun(choice.run);}} onClose={onClose}/>;
}

export type MediaQuickStart="crop"|"annotate";
type QuickProps={canAnnotate:boolean;onStart:(mode:MediaQuickStart)=>void;onModify?:()=>void};
/** The quick tools for a picture: Quick crop and Annotate open their mode in the full view, Modify with AI takes the
 *  picture to the editor. As menu entries for the Simple chat's "All actions". */
export function mediaQuickActions({canAnnotate,onStart,onModify}:QuickProps):MediaAction[]{
  return [
    {id:"crop",label:"Quick crop",icon:<Crop size={14}/>,onSelect:()=>onStart("crop")},
    ...(canAnnotate?[{id:"annotate",label:"Annotate",icon:<PenLine size={14}/>,onSelect:()=>onStart("annotate")}]:[]),
    ...(onModify?[{id:"modify",label:"Modify with AI",icon:<Sparkles size={14}/>,onSelect:onModify}]:[]),
  ];
}
/** The same quick tools as buttons, for the full view's own bar (rule 80). */
export function MediaQuickTools({busy,...props}:QuickProps&{busy:boolean}){
  return <>{mediaQuickActions(props).map(item=><Button key={item.id} disabled={busy} onClick={item.onSelect}>{item.icon}{item.label}</Button>)}</>;
}

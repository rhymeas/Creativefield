import {ArrowUpRight,Crop,Download,ImagePlus,LayoutGrid,Pencil,Repeat,Sparkles,Trash2,Video} from "lucide-react";
import {Button,ChoiceDialog,IconButton,type MediaToolSet} from "./components";

/* What can be done with one picture or clip, drawn once for every place that shows it: the full view (MediaViewer)
   and the Simple chat under each result (rule 80). The actions themselves come from the app once, through
   MediaEditProvider; whoever shows the row keeps its own busy state and closes or stays as it needs. */

export type MediaChooser="openIn"|"reference";

/** One row (rule 67): Recreate is the yellow call to action; the rest are quiet icons with their names as tooltips. */
export function MediaToolbar({tools,mediaType,src,name,busy,recreate,onEdit,onRun,onChoose,onDelete}:{
  tools?:MediaToolSet;mediaType:"image"|"video";src:string;name:string;busy:boolean;
  recreate?:()=>Promise<void>|void;
  /** Opens the picture in the editor (FotoField), when the app can edit. */
  onEdit?:()=>void;
  /** Runs one action; the owner shows busy and what happens next. */
  onRun:(run:()=>Promise<void>|void)=>void;
  /** Opens the list of places for "Open in" or "Use as reference in". */
  onChoose:(which:MediaChooser)=>void;
  /** Asks to delete (the owner confirms). */
  onDelete?:()=>void;
}){
  return <>
    {recreate&&<Button variant="brand" disabled={busy} onClick={()=>onRun(recreate)}><Repeat size={14}/>Recreate</Button>}
    {tools?.animate&&mediaType==="image"&&<IconButton label="Animate" disabled={busy} onClick={()=>onRun(tools.animate!)}><Video size={14}/></IconButton>}
    {onEdit&&<IconButton label="Edit" disabled={busy} onClick={onEdit}><Pencil size={14}/></IconButton>}
    {!!tools?.openIn?.length&&<IconButton label="Open in" disabled={busy} onClick={()=>onChoose("openIn")}><LayoutGrid size={14}/></IconButton>}
    {!!tools?.reference?.length&&<IconButton label="Use as reference" disabled={busy} onClick={()=>tools.reference!.length===1?onRun(tools.reference![0].run):onChoose("reference")}><ImagePlus size={14}/></IconButton>}
    {tools?.upscale&&<Button variant="secondary" disabled={busy} onClick={()=>onRun(tools.upscale!)}><ArrowUpRight size={14}/>Upscale</Button>}
    <a className="ds-iconbtn" href={tools?.downloadHref??src} download={name} aria-label="Download" title="Download"><Download size={14}/></a>
    {onDelete&&<IconButton label="Delete" disabled={busy} onClick={onDelete}><Trash2 size={14}/></IconButton>}
  </>;
}

/** The places a picture can go ("Open in", "Use as reference in"), as the one choice dialog. */
export function MediaToolChooser({tools,which,onRun,onClose}:{tools?:MediaToolSet;which:MediaChooser|null;onRun:(run:()=>Promise<void>|void)=>void;onClose:()=>void}){
  if(!which||!tools)return null;
  return <ChoiceDialog open title={which==="openIn"?"Open in":"Use as reference in"} options={(tools[which]??[]).map(choice=>({value:choice.id,label:choice.label,note:choice.note,icon:choice.icon}))}
    onPick={id=>{const choice=tools[which]?.find(item=>item.id===id);onClose();if(choice)onRun(choice.run);}} onClose={onClose}/>;
}

export type MediaQuickStart="crop"|"annotate";
/** The full view's quick tools for a picture: Quick crop and Annotate open their mode in the full view, Modify with AI
 *  takes the picture to the editor. One set for the full view and the Simple chat (rule 80). */
export function MediaQuickTools({busy,canAnnotate,onStart,onModify}:{busy:boolean;canAnnotate:boolean;onStart:(mode:MediaQuickStart)=>void;onModify?:()=>void}){
  return <>
    <Button disabled={busy} onClick={()=>onStart("crop")}><Crop size={14}/>Quick crop</Button>
    {canAnnotate&&<Button disabled={busy} onClick={()=>onStart("annotate")}>Annotate</Button>}
    {onModify&&<Button disabled={busy} onClick={onModify}><Sparkles size={14}/>Modify with AI</Button>}
  </>;
}

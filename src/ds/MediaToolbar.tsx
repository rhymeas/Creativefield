import {useEffect,useRef,useState,type ReactNode} from "react";
import {Crop,Download,ImagePlus,LayoutGrid,Maximize2,MessageSquare,MoreHorizontal,PenLine,Pencil,Repeat,Sparkles,Trash2,Video,Workflow} from "lucide-react";
import {Button,IconButton,IconLink} from "./buttons";
import {ChoiceDialog,MenuButton,type MediaToolSet,type MediaToolChoice} from "./components";
import "./media-toolbar.css";

/* What can be done with one picture or clip, drawn once for every place that shows it: the full view (MediaViewer)
   and the Simple chat under each result (rule 80). The actions themselves come from the app once, through
   MediaEditProvider; whoever shows the row keeps its own busy state and closes or stays as it needs. */

export type MediaChooser="openIn"|"reference";
/** One entry of the "All actions" menu. */
export type MediaAction={id:string;label:string;icon?:ReactNode;onSelect:()=>void};

/** One row (rule 67): Recreate is the yellow call to action, then the actions in one order: Upscale (the one with its
 *  word), then Edit, Download, Delete, Open in, where it sits, the owner's own `more`, Animate, Use as reference as quiet
 *  icons. The first four show; only a fifth brings the "All actions" menu, which holds the rest (user 2026-12-07). */
const SHOWN=4;
export function MediaToolbar({tools,mediaType,src,name,busy,recreate,more=[],onEdit,onRun,onChoose,onDelete,openInElsewhere,placeElsewhere}:{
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
  /** The owner shows where the piece sits itself (the full view's top bar, MediaPlaceButton), so it is left out here. */
  placeElsewhere?:boolean;
  openInElsewhere?:boolean;
}){
  const place=usePlace(placeElsewhere?undefined:tools,src);
  const [choices,setChoices]=useState<MediaToolChoice[]>();
  const [reading,setReading]=useState(false);
  const request=useRef(0);
  useEffect(()=>{
    setChoices(undefined);setReading(false);
    return ()=>{request.current++;};
  },[src]);
  async function upscale(){
    if(!tools?.upscaleChoices){if(tools?.upscale)onRun(tools.upscale);return;}
    const id=++request.current;
    setReading(true);
    try{
      const items=await tools.upscaleChoices();
      if(id===request.current)setChoices(items);
    }catch(error){
      if(id===request.current)onRun(async()=>{throw error;});
    }finally{if(id===request.current)setReading(false);}
  }
  /* Download is a link (the browser saves the file); Upscale, Edit, Download and Delete come first, so it always shows. */
  const actions:Array<MediaAction&{href?:string}>=[
    ...(tools?.upscale||tools?.upscaleChoices?[{id:"upscale",label:reading?"Reading size…":"Upscale",icon:<Maximize2 size={14}/>,onSelect:()=>void upscale()}]:[]),
    ...(onEdit?[{id:"edit",label:"Edit",icon:<Pencil size={14}/>,onSelect:onEdit}]:[]),
    {id:"download",label:"Download",icon:<Download size={14}/>,href:tools?.downloadHref??src,onSelect:()=>{}},
    /* Delete is never hidden under "All actions" (user 2026-12-05): it is fourth at the latest, confirmed by the owner. */
    ...(onDelete?[{id:"delete",label:"Delete",icon:<Trash2 size={14}/>,onSelect:onDelete}]:[]),
    ...(!openInElsewhere&&tools?.openIn?.length?[{id:"open-in",label:"Open in",icon:<LayoutGrid size={14}/>,onSelect:()=>onChoose("openIn")}]:[]),
    /* Where it sits: "Open in Canvas · Board 4" or "Open in chat · …" (only when it sits somewhere, rule 26). */
    ...(place?[{id:"place",label:place.label,icon:place.kind==="board"?<Workflow size={14}/>:<MessageSquare size={14}/>,onSelect:()=>onRun(place.run)}]:[]),
    ...more,
    ...(tools?.animate&&mediaType==="image"?[{id:"animate",label:"Animate",icon:<Video size={14}/>,onSelect:()=>onRun(tools.animate!)}]:[]),
    ...(tools?.reference?.length?[{id:"reference",label:"Use as reference",icon:<ImagePlus size={14}/>,onSelect:()=>tools.reference!.length===1?onRun(tools.reference![0].run):onChoose("reference")}]:[]),
  ];
  const shown=actions.slice(0,SHOWN),menu=actions.slice(SHOWN);
  return <>
    {recreate&&<Button variant="brand" disabled={busy} onClick={()=>onRun(recreate)}><Repeat size={14}/>Recreate</Button>}
    {shown.map(item=>item.id==="upscale"
      /* Upscale keeps its word: a finish pass people look for, an icon alone hides it (rule 67). */
      ?<Button key={item.id} variant="secondary" disabled={busy||reading} onClick={item.onSelect}>{item.icon}{item.label}</Button>
      :item.href
      ?<IconLink key={item.id} href={item.href} download={name} label={item.label}>{item.icon}</IconLink>
      :<IconButton key={item.id} label={item.label} disabled={busy} onClick={item.onSelect}>{item.icon}</IconButton>)}
    {!!menu.length&&<MenuButton label="All actions" icon={<MoreHorizontal size={14}/>} items={menu.map(item=>({...item,disabled:busy,onSelect:()=>item.onSelect()}))}/>}
    {choices&&<ChoiceDialog open title="Upscale" options={choices.map(c=>({value:c.id,label:c.label,note:c.note}))}
      onPick={id=>{const choice=choices.find(c=>c.id===id);setChoices(undefined);if(choice)onRun(choice.run);}}
      onClose={()=>setChoices(undefined)}/>}
  </>;
}

/** "Open in Canvas · <board>" or "Open in chat" as one quiet button, when the piece sits somewhere (rule 67). */
export function MediaPlaceButton({tools,src,onRun}:{tools?:MediaToolSet;src:string;onRun:(run:()=>Promise<void>|void)=>void}){
  const place=usePlace(tools,src);
  return place?<Button onClick={()=>onRun(place.run)}>{place.kind==="board"?<Workflow size={14}/>:<MessageSquare size={14}/>}{place.label}</Button>:null;
}

/** The piece's board or chat, asked once per piece (the app's tools are a new object every render). */
function usePlace(tools:MediaToolSet|undefined,src:string){
  const [place,setPlace]=useState<Awaited<ReturnType<NonNullable<MediaToolSet["place"]>>>>();
  const latest=useRef(tools);latest.current=tools;
  const asks=!!tools?.place;
  useEffect(()=>{
    let current=true;setPlace(undefined);
    void latest.current?.place?.().then(found=>{if(current)setPlace(found);}).catch(()=>{});
    return()=>{current=false;};
  },[src,asks]);
  return place;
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
export function MediaQuickTools({busy,onOpenIn,...props}:QuickProps&{busy:boolean;onOpenIn?:()=>void}){
  return <>{onOpenIn&&<Button disabled={busy} onClick={onOpenIn}><LayoutGrid size={14}/>Open in</Button>}{mediaQuickActions(props).map(item=><Button key={item.id} disabled={busy} onClick={item.onSelect}>{item.icon}{item.label}</Button>)}</>;
}

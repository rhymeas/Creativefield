import {useState} from "react";
import {examplePicture, useExamplePool, useExampleIndex} from "./example-lists";
import type {ReactNode} from "react";
import {useStillPreviews,Block,Button,EmptyState,Hero,PresetCard,PresetGrid,SearchField,SectionHeader,SegmentedTabs,Toolbar } from "../ds";
import {Box,Brush,Camera,Clapperboard,Film,Flame,Footprints,FolderOpen,ImagePlus,Maximize2,MessageCircle,Palette,RotateCw,Shapes,UserRound,UserRoundPen} from "lucide-react";
import {LOAD_TURN} from "./reload-turn";
import {RunHere} from "./RunHere";
import type {Connection} from "./navigation";
import {START_GROUPS,leadFeatured,matchTasks,type StartTask,type StartTaskId} from "./start-tasks";

const ICONS:Record<StartTaskId,ReactNode>={
  ad:<Camera size={20}/>,block:<Camera size={20}/>,"effect-clips":<Flame size={20}/>,"swap-person":<UserRoundPen size={20}/>,"copy-moves":<Footprints size={20}/>,"new-look":<Palette size={20}/>,"swap-thing":<Shapes size={20}/>,
  sharpen:<Maximize2 size={20}/>,video:<Film size={20}/>,film:<Clapperboard size={20}/>,keyframes:<Film size={20}/>,filmstudio:<Clapperboard size={20}/>,picture:<ImagePlus size={20}/>,"fix-picture":<Brush size={20}/>,angles:<RotateCw size={20}/>,
  character:<UserRound size={20}/>,talk:<MessageCircle size={20}/>,model3d:<Box size={20}/>,library:<FolderOpen size={20}/>,
};

/** What a task works on: the filter over the cards, in the words a visitor looks for. */
/* Library holds every medium: it shows under All only. */
const MEDIUM:Partial<Record<StartTaskId,"Pictures"|"Video"|"Film"|"3D">>={
  "fix-picture":"Pictures",picture:"Pictures",angles:"Pictures",ad:"Pictures",sharpen:"Pictures",
  video:"Video","effect-clips":"Video",talk:"Video","swap-person":"Video","swap-thing":"Video","new-look":"Video","copy-moves":"Video",
  filmstudio:"Film",film:"Film",keyframes:"Film",block:"Film",character:"Film",model3d:"3D",
};
const MEDIA=["Pictures","Video","Film","3D"] as const;

/** "All tools": one card per task this computer can run, each opening its screen directly. The start field narrows them
    by name and line.
    A task with its own workflow opens the composer on that workflow through `onOpen`. */
export function StartScreen({tools,onOpen,hosted=false,connection,onComfyKey}:{tools:StartTask[];onOpen?:(task:StartTask)=>void;hosted?:boolean;/** From navigation: set on the website while nothing is connected. */connection?:Connection;onComfyKey?:()=>void}){
  const [query,setQuery]=useState("");
  /* The media are a quiet filter, not stacked blocks: "All" is one grid without gaps between groups. */
  const [group,setGroup]=useState<string>("All");
  /* Example pictures are dropped into public/examples and listed in its index.json ({"video": "video.webp"}, or
     {"new-look": {"image": "after.webp", "before": "before.webp"}} for a before/after tile): no code change per picture. */
  const examples = useExampleIndex();
  const pool = useExamplePool();
  const still = useStillPreviews();
  /* Screen order first, then the search: it keeps that order among name matches and puts model matches after them. */
  const shown=matchTasks(leadFeatured(START_GROUPS.flatMap(g=>tools.filter(t=>t.group===g))),query);
  return <div className="cf-start">
    <Hero spotlight title="What do you want to make?" text={connection==="pc-or-comfy"?"Edit a photo, plan a film or look at 3D right here. For new pictures and videos, connect your PC or Comfy.":hosted?"Editing photos and planning a film is free here. New pictures and videos need the free app or your own Comfy key.":"Turn a few words, a photo or a clip into pictures, video and 3D."} media={<img className="ds-rotvid" src="/examples/landing/hero-reel.webp" alt=""/>}>
      {connection&&<RunHere connection={connection} note="" onComfyKey={onComfyKey}/>}
      <SearchField label="Find a tool" value={query} onChange={setQuery} placeholder="Find a tool"/>
    </Hero>
    <Toolbar>
      <SectionHeader title="All tools" large/>
      <SegmentedTabs quiet large label="Show tools" value={group} onChange={setGroup} items={["All",...MEDIA.filter(m=>shown.some(t=>MEDIUM[t.id]===m))].map(id=>({id,label:id}))}/>
    </Toolbar>
    {shown.length===0?<EmptyState title="No tool matches." action={<Button variant="ghost" onClick={()=>setQuery("")}>Show all tools</Button>}/>:
    <div className="cf-start__tools"><Block label={group}><PresetGrid label={group}>
      {shown.filter(t=>group==="All"||MEDIUM[t.id]===group).map(t=>{const at=shown.indexOf(t),turn=pool.length?pool.slice((at*3+LOAD_TURN)%pool.length).concat(pool.slice(0,(at*3+LOAD_TURN)%pool.length)):[],entry=examples[t.id],before=typeof entry==="object"&&entry?.before?`/examples/${entry.before}`:undefined,own=examplePicture(entry)??t.thumb;return <PresetCard key={t.id} size="tool" promo={t.promo} video={still ? undefined : t.video} before={before} thumb={own??turn[0]} thumbs={turn} label={t.label} hint={t.text} icon={ICONS[t.id]} onSelect={()=>{if(onOpen)onOpen(t);else location.hash=t.href.slice(1);}}/>;})}
    </PresetGrid></Block></div>}
  </div>;
}

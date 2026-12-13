import {useState} from "react";
import {examplePicture, useExamplePool, useExampleIndex} from "./example-lists";
import type {ReactNode} from "react";
import {useStillPreviews,Block,Button,EmptyState,Hero,RotatingVideo,PresetCard,PresetGrid,SearchField,SectionHeader,SegmentedTabs,Toolbar } from "../ds";
import {Box,Brush,Camera,Clapperboard,Film,Flame,Footprints,ImagePlus,Maximize2,MessageCircle,Palette,RotateCw,Shapes,UserRound,UserRoundPen} from "lucide-react";
import {POOL_VIDEOS,poolPoster} from "./reels";
import {LOAD_TURN} from "./reload-turn";
import {START_GROUPS,leadFeatured,matchTasks,type StartTask,type StartTaskId} from "./start-tasks";

const ICONS:Record<StartTaskId,ReactNode>={
  ad:<Camera size={20}/>,block:<Camera size={20}/>,"effect-clips":<Flame size={20}/>,"swap-person":<UserRoundPen size={20}/>,"copy-moves":<Footprints size={20}/>,"new-look":<Palette size={20}/>,"swap-thing":<Shapes size={20}/>,
  sharpen:<Maximize2 size={20}/>,video:<Film size={20}/>,film:<Clapperboard size={20}/>,keyframes:<Film size={20}/>,filmstudio:<Clapperboard size={20}/>,picture:<ImagePlus size={20}/>,"fix-picture":<Brush size={20}/>,angles:<RotateCw size={20}/>,
  character:<UserRound size={20}/>,talk:<MessageCircle size={20}/>,model3d:<Box size={20}/>,
};

/** "All tools": one card per task this computer can run, each opening its screen directly. The start field narrows them
    by name and line.
    A task with its own workflow opens the composer on that workflow through `onOpen`. */
export function StartScreen({tools,onOpen,hosted=false}:{tools:StartTask[];onOpen?:(task:StartTask)=>void;hosted?:boolean}){
  const [query,setQuery]=useState("");
  /* The four tools are a quiet filter, not stacked blocks: "All" is one grid without gaps between groups. */
  const [group,setGroup]=useState<string>("All");
  /* Example pictures are dropped into public/examples and listed in its index.json ({"video": "video.webp"}, or
     {"new-look": {"image": "after.webp", "before": "before.webp"}} for a before/after tile): no code change per picture. */
  const examples = useExampleIndex();
  const pool = useExamplePool();
  const still = useStillPreviews();
  const shown=matchTasks(tools,query);
  return <div className="cf-start">
    <Hero spotlight accent="make?" title="What do you want to make?" text={hosted?"Explore the tools here. Rendering uses your own Comfy account and credits.":"Free and open source, powered by ComfyUI. Nothing leaves your computer."} media={<RotatingVideo poster={poolPoster(POOL_VIDEOS[LOAD_TURN%POOL_VIDEOS.length])} srcs={POOL_VIDEOS.slice(LOAD_TURN%POOL_VIDEOS.length).concat(POOL_VIDEOS.slice(0,LOAD_TURN%POOL_VIDEOS.length))}/>}>
      <SearchField label="Search tools" value={query} onChange={setQuery} placeholder="Search tools"/>
    </Hero>
    <Toolbar>
      <SectionHeader title="All tools" large/>
      <SegmentedTabs quiet large label="Show tools" value={group} onChange={setGroup} items={["All",...START_GROUPS.filter(g=>shown.some(t=>t.group===g))].map(id=>({id,label:id}))}/>
    </Toolbar>
    {shown.length===0?<EmptyState title="No tool matches." action={<Button variant="ghost" onClick={()=>setQuery("")}>Show all tools</Button>}/>:
    <div className="cf-start__tools"><Block label={group}><PresetGrid label={group}>
      {leadFeatured(START_GROUPS.flatMap(g=>shown.filter(t=>t.group===g&&(group==="All"||group===g)))).map(t=>{const at=shown.indexOf(t),turn=pool.length?pool.slice((at*3+LOAD_TURN)%pool.length).concat(pool.slice(0,(at*3+LOAD_TURN)%pool.length)):[],entry=examples[t.id],before=typeof entry==="object"&&entry?.before?`/examples/${entry.before}`:undefined,own=examplePicture(entry)??t.thumb;return <PresetCard key={t.id} size="tool" featured={t.featured} promo={t.promo} video={still ? undefined : t.video} before={before} thumb={own??turn[0]} thumbs={turn} label={t.label} hint={t.text} icon={ICONS[t.id]} onSelect={()=>{if(onOpen)onOpen(t);else location.hash=t.href.slice(1);}}/>;})}
    </PresetGrid></Block></div>}
  </div>;
}

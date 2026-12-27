import {useEffect,useState} from "react";
import {examplePicture, useExampleIndex} from "./example-lists";
import {useStillPreviews,Button,LazyVideo,Meta,PresetCard,RotatingVideo,WelcomeDialog} from "../ds";
import {BRAND_WORDMARK as logo} from "../ds/BrandLogo";
import {POOL_VIDEOS,poolPoster} from "./reels";
import {computerLine, readComputer, type Computer} from "./computer-line";
import {firstVisit} from "./route-state";
import {LOAD_TURN} from "./reload-turn";
import type {StartTask,StartTaskId} from "./start-tasks";

const WELCOME_KEY = "creativefield.welcome.v2";
/** Fired when the welcome closes: the first-start setup waits for it, so the two never stack (walkthrough 2026-12-10). */
export const WELCOME_CLOSED = "cf-welcome-closed";
/** Whether the welcome is (still) to be shown in this browser. */
export function welcomeShowing(hasCloudSignIn = false, hasAccountEntry = false) {
  // A returning account already passed the hosted introduction.
  if(hasAccountEntry && !hasCloudSignIn)return false;
  // A guest who saw the landing page already chose where to go. Local setup still
  // waits for an explicit dismissal, even on a machine that visited the website.
  try { return localStorage.getItem(WELCOME_KEY) !== "dismissed" && (!hasCloudSignIn || firstVisit()); }
  catch { return false; }
}
/** The places a newcomer is offered first, in this order; only the ones that run here are shown (rule 26). */
/* "Make a picture" leads: the first setup prepares a picture model, so it is the first thing that works (walkthrough 2026-12-10). */
const FIRST_PICKS: StartTaskId[] = ["picture","video","fix-picture","model3d","film","character"];
const WELCOME_CLIPS: Partial<Record<StartTaskId, string>> = {"fix-picture":"fotofield",model3d:"3d"};

function WelcomeClipCard({task,clip,onSelect}:{task:StartTask;clip:string;onSelect:()=>void}) {
  const poster = `/examples/welcome-${clip}.webp`;
  const reducedMotion = useStillPreviews();
  return <PresetCard size="tool" featured={task.featured} label={task.label} hint={task.text} onSelect={onSelect}
    icon={<span className="ds-welcome__clip"><img src={poster} alt=""/>{!reducedMotion&&<LazyVideo src={`/examples/welcome-${clip}.mp4`} poster={poster}/>}</span>}/>;
}

/** A short introduction, shown once per browser and dismissible at any time. A pick opens that tool directly. */
export function Welcome({tools,onOpen,onCloud,cloudLabel}:{tools:StartTask[];onOpen:(task:StartTask)=>void;/** A hosted try-out: renders run on the visitor's own Comfy Cloud account, signed in from here. */onCloud?:()=>void;/** The primary label for onCloud; hosted accounts say "Create free account". */cloudLabel?:string}) {
  const [open, setOpen] = useState(() => welcomeShowing(!!onCloud,!!cloudLabel));
  const examples = useExampleIndex(open);
  /* On the app on this computer the note says what it can run; elsewhere the address answers 404 and the note stays generic. */
  const [computer,setComputer]=useState<Computer|null>(null);
  useEffect(()=>{if(!open||onCloud)return;let current=true;void readComputer().then(found=>{if(current)setComputer(found);});return()=>{current=false;};},[open,onCloud]);
  const close = () => {
    try { localStorage.setItem(WELCOME_KEY, "dismissed"); } catch { /* storage may be unavailable */ }
    setOpen(false);
    window.dispatchEvent(new Event(WELCOME_CLOSED));
  };
  const picks=FIRST_PICKS.map(id=>tools.find(t=>t.id===id)).filter((t):t is StartTask=>!!t).slice(0,4);
  return <WelcomeDialog open={open} onClose={close} logo={logo}
    title="What will you make today?"
    text="Turn a few words, a photo or a clip into pictures, video and 3D. Pick a place to start, or look around first."
    media={<RotatingVideo poster={poolPoster(POOL_VIDEOS[LOAD_TURN%POOL_VIDEOS.length])} srcs={[POOL_VIDEOS[LOAD_TURN%POOL_VIDEOS.length]]}/>}
    picks={picks.length?<>{picks.map((t,index)=>{const select=()=>{close();onOpen(t);};const clip=WELCOME_CLIPS[t.id];/* Only the first pick is highlighted: the eye goes to what works first (walkthrough finding 8). */const lead={...t,featured:index===0};return clip?<WelcomeClipCard key={t.id} task={lead} clip={clip} onSelect={select}/>:<PresetCard key={t.id} size="tool" featured={lead.featured} label={t.label} hint={t.text} thumb={examplePicture(examples[t.id])??t.thumb} onSelect={select}/>;})}</>:undefined}
    note={<Meta>{onCloud?cloudLabel?"Your work is kept in your account. A Comfy key is optional and can be added later.":"Renders run on your own Comfy account and credits, the free plan included. Your key stays in this browser.":computer?computerLine(computer):"To make things on this computer, CreativeField needs the free program ComfyUI and its models."}</Meta>}
    action={onCloud?<><Button variant="secondary" onClick={close}>Look around</Button><Button variant="primary" onClick={()=>{close();onCloud();}}>{cloudLabel??"Use with Comfy Cloud"}</Button></>:<Button variant="primary" onClick={()=>{close();if(picks[0])onOpen(picks[0]);}}>Let's create</Button>}/>;
}

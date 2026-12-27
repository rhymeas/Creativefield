import {useState} from "react";
import {Cloud,Cpu,Download,Image as ImageIcon,KeyRound,MessageCircle,Monitor,Rocket,ShieldCheck,Sparkles} from "lucide-react";
import type {ReactNode} from "react";
import {Button,Dialog,HowItWorks,LinkButton,ModeTabs,SectionHeader,StatusText,Toolbar} from "../ds";
import {GITHUB_URL, GITHUB_ZIP, STORY_SKILL_ZIP} from "../desktop-release";

export {GITHUB_URL, GITHUB_ZIP, STORY_SKILL_ZIP};

/* The website's download page, written here: importing it would pull the website's chunks apart (landing budget). */
const GET_APP="#home/download";

type Section="start"|"run"|"data"|"download";
/* The guide's sections are its modes (rule 32): large tabs with an icon, so they read as a choice of pages. */
const SECTIONS:{id:Section;label:string;icon:ReactNode}[]=[{id:"start",label:"Start",icon:<Rocket size={16}/>},{id:"run",label:"Where it runs",icon:<Cloud size={16}/>},{id:"data",label:"Your data",icon:<ShieldCheck size={16}/>},{id:"download",label:"Download",icon:<Download size={16}/>}];

/* A plain-words guide for people who are not technical: how to start, how the cloud and ChatGPT fit in, where their
   things are kept, and the download. It is part of the page itself: nothing is fetched or sent to open it. `hosted`
   is the website, where renders run on the visitor's own Comfy account; otherwise CreativeField runs on this
   computer. */
export function Guide({hosted,cloudConnected,onClose,onCloudSignIn}:{hosted:boolean;cloudConnected:boolean;onClose:()=>void;onCloudSignIn?:()=>void}){
  const [section,setSection]=useState<Section>("start");
  const download=<>{hosted
    ?<LinkButton variant="brand" href={GET_APP} onClick={onClose}><Download size={14}/>Download CreativeField</LinkButton>
    :<LinkButton variant="brand" href={`${GITHUB_URL}/releases/latest`} target="_blank" rel="noreferrer"><Download size={14}/>Download CreativeField</LinkButton>}</>;
  const signIn=hosted&&<Toolbar>{cloudConnected?<StatusText tone="ok">Signed in to Comfy Cloud</StatusText>:onCloudSignIn&&<Button variant="primary" onClick={onCloudSignIn}>Sign in to Comfy Cloud</Button>}<LinkButton variant="secondary" href={GET_APP} onClick={onClose}>Download CreativeField</LinkButton></Toolbar>;
  return <Dialog open wide title="How CreativeField works" onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Got it</Button>}>
    <div className="cf-form">
      <ModeTabs label="Guide section" value={section} onChange={setSection} items={SECTIONS}/>
      {section==="start"&&<><HowItWorks title="Get started in three steps" lead="CreativeField turns a few words, a photo or a clip into pictures and video. You don't need to know anything about AI."
        steps={[
          {icon:<Download size={20}/>,title:"Download and open",text:hosted?"Download CreativeField to your computer and open it. You find it under Download.":"Download CreativeField to your computer and open it. If you are reading this in the app, that is done."},
          {icon:<Cpu size={20}/>,title:"Set up CreativeField",text:'Press "Set up CreativeField" once. You choose pictures or video and see how much it downloads before it starts.'},
          {icon:<Sparkles size={20}/>,title:"Make a picture or video",text:"Open Image or Video at the top, write what you want to see and press Generate. The result appears beside it and in the Library."},
        ]}/>{signIn}</>}
      {section==="run"&&<>
        <HowItWorks title="Who does the work" lead={'Making pictures and video needs a strong graphics card. On a tool, "Run on" picks who does the work: it is in the account menu, on a phone under More.'}
          steps={[
            {icon:<Cpu size={20}/>,title:"Your own computer",text:hosted?"Free and private: download CreativeField and run it on a computer with an NVIDIA graphics card. A website can't do this part.":'Free and private: after setup, this computer makes everything. Pick "This computer" under Run on.'},
            {icon:<Sparkles size={20}/>,title:"Comfy Router",text:"Well-known online models, such as FLUX 2 Pro for pictures and Seedance or Kling for video, paid with your own Comfy credits. Works on any Comfy plan, the free one included."},
            {icon:<Cloud size={20}/>,title:"Comfy Cloud",text:"Comfy's computers do the work and use your Comfy credits. Comfy allows this on paid plans only."},
            {icon:<MessageCircle size={20}/>,title:"ChatGPT",text:hosted?"In the downloaded app, FotoField can edit pictures through your own ChatGPT sign-in and plan. It isn't offered on this website.":"FotoField can edit pictures through your own ChatGPT sign-in and plan. Pick ChatGPT under Run on, then sign in once in Settings, ChatGPT."},
          ]}/>
        {signIn}
      </>}
      {section==="data"&&<HowItWorks title="Where your things are kept" lead={hosted?"Here is exactly where each thing lives.":"CreativeField runs on this computer, so your things stay here."}
        steps={hosted
          ?[{icon:<KeyRound size={20}/>,title:"Your Comfy Cloud key",text:"Saved in this browser only. The site holds it in memory while you use it and forgets it when it restarts; it is never written to disk or a database."},
            {icon:<Monitor size={20}/>,title:"Drafts and choices",text:"Prompt drafts are kept with your account until you send them or sign out. Choices such as this guide stay in this browser."},
            {icon:<ImageIcon size={20}/>,title:"Pictures and videos",text:"Files you add and results you make sit in your own private workspace on this site, because Comfy Cloud needs them to make things. No other visitor can open it, and everything is deleted after a day without a visit. Download what you want to keep; the downloaded app keeps every file on your computer."}]
          :[{icon:<Monitor size={20}/>,title:"On this computer",text:"Projects, pictures, videos and keys are stored on this computer. Prompt drafts are kept with your account until you send them or sign out."},
            {icon:<Cloud size={20}/>,title:"Online runs",text:"Only when you pick Comfy Cloud, Comfy Router or ChatGPT is what you give a run sent to that service, on your own account."}]}/>}
      {section==="download"&&<>
        <HowItWorks title="Get the app" action={download} lead="Free and open source. It runs on your own computer and keeps your work there."
          steps={[
            {icon:<Download size={20}/>,title:"Download",text:"Get the Windows or Mac program. Making pictures and video on the Mac itself is not tested yet."},
            {icon:<Cpu size={20}/>,title:"What it needs",text:"To make things on your own computer: a Windows computer with an NVIDIA graphics card. Without one, you can use Comfy's cloud with your own Comfy key."},
            {icon:<Sparkles size={20}/>,title:"Open and set up",text:'Open CreativeField and press "Set up CreativeField" once. It installs everything it needs by itself.'},
          ]}/>
        {/* The storytelling method behind the Film Studio, as a skill for Claude and Codex (scripts/narrative-engine, packed by package.mjs). */}
        <SectionHeader title="Storytelling skill for Claude and Codex" end={<LinkButton variant="secondary" href={STORY_SKILL_ZIP} download><Download size={14}/>Download skill</LinkButton>}
          meta="The story method our Film Studio follows: no skipped steps between shots, three possible ways for each key moment, an independent check, and how long each shot stays on screen."/>
        <HowItWorks compact title="Storytelling skill for Claude and Codex" lead=""
          steps={[
            {icon:<Download size={20}/>,title:"Unzip it",text:"Into .claude/skills in your home folder for Claude Code, or .codex/skills for Codex."},
            {icon:<Sparkles size={20}/>,title:"Ask for a story",text:"Give a one-line idea or a shot list. The skill plans the beats and shots, checks them, and says what is missing."},
          ]}/>
      </>}
    </div>
  </Dialog>;
}

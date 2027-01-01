import {useState,type ReactNode} from "react";
import {Button,Dialog,Toolbar} from "./index";
import {FilmDemoCard,FilmDemosDialog,type DemoView,type FilmDemoInfo} from "../film-studio/FilmDemos";
import type {InstallJob} from "../team/install-job";
import type {Call} from "../team/api";

/* The example films dialog of Film Studio (src/film-studio/FilmDemos.tsx) with sample data: every card state. */
const call=(async()=>undefined) as unknown as Call;
const demo=(id:string,title:string,over:Partial<FilmDemoInfo>={}):FilmDemoInfo=>({id,title,seconds:49,shots:19,film:"/reels/wan22-i2v-5b.mp4",poster:"/reels/wan22-i2v-5b.png",bytes:190e6,canInstall:true,state:"offered",license:{name:"CC BY 4.0",url:"https://creativecommons.org/licenses/by/4.0/"},...over});
const stopped=(state:"stopped"|"failed",title:string,error?:string):InstallJob=>({capabilityId:"film-demo:sample",workerId:"",title,state,error,items:[]});
const STATES:[string,DemoView,Partial<FilmDemoInfo>?][]=[
  ["Offered",{step:"offered"}],["Waiting",{step:"waiting"}],["Downloading",{step:"downloading",line:"Downloading · 42%"}],
  ["Paused",{step:"paused",job:stopped("stopped","Paused")}],["Importing",{step:"importing"}],
  ["Failed",{step:"failed",job:stopped("failed","The Last Crossing","The example project could not be saved. Press Try again.")}],
  ["Ready",{step:"ready",projectId:"sample"}],
  ["Film Studio too old",{step:"update"},{update:true,reason:"This Film Studio cannot open example projects yet. Update Film Studio, then try again."}],["Updating",{step:"updating"}],["On a phone",{step:"offered"},{canInstall:false}],
];

export function FilmDemoDemos({Section}:{Section:(props:{title:string;children:ReactNode})=>ReactNode}){
  const [open,setOpen]=useState<"states"|"offer">();
  return <Section title="Film Studio example films">
    <Toolbar><Button onClick={()=>setOpen("states")}>Example films: every state</Button><Button onClick={()=>setOpen("offer")}>Example films: as offered</Button></Toolbar>
    <Dialog open={open==="states"} title="Example films" onClose={()=>setOpen(undefined)}>
      <div className="cf-filmdemos">
        {STATES.map(([title,view,over])=><FilmDemoCard key={title} demo={demo(title,title,over)} view={view} call={call} workspaceId="showcase"
          onWatch={()=>{}} onDownload={()=>{}} onRetry={()=>{}} onOpen={()=>{}}/>)}
      </div>
    </Dialog>
    <FilmDemosDialog open={open==="offer"} demos={[demo("crossing","The Last Crossing"),demo("fjord","Fjord",{seconds:30,shots:8,bytes:1.2e9})]} call={call} workspaceId="showcase"
      onClose={()=>setOpen(undefined)} onDownload={()=>{}} onRetry={()=>{}} onOpen={()=>{}}/>
  </Section>;
}

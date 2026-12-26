import type {ArticleBlock} from "../../ds";
import {workspaceGuides} from "./workspace-list";
import {JOURNAL_MEDIA,type JournalPost} from "./types";

/** One topic file in workspaces/. A guide with `steps` uses the studio films (scripts/journal-films/studio). */
type Guide={slug:string;area:string;title:string;date:string;lead:string;example:string;check:string;alt:string;action?:string;
  caption?:string;/** The lead film has sound: it waits for Play and shows its controls. */sound?:boolean;steps?:{title:string;text:string}[];compare?:{before:string;after:string}};

/** The lead film, three steps that each show themselves, one picture to compare by hand, one thing to try. */
function studioGuide({area,steps=[],compare,caption,sound,example,check,alt}:Guide,path:string):ArticleBlock[]{
  return [
    {kind:"figure",wide:true,src:path+".webp",video:path+".mp4",film:sound,alt,caption:caption??"Recorded in CreativeField. Waiting time is cut.",
      phone:{src:path+"-phone.webp",video:path+"-phone.mp4"}},
    {kind:"steps",items:steps.map((step,i)=>({...step,media:{src:`${path}-${i+1}.webp`,video:`${path}-${i+1}.mp4`,alt:step.title}}))},
    {kind:"heading",text:"What to look for"},
    {kind:"text",text:check},
    ...(compare?[{kind:"compare" as const,wide:true,before:path+"-before.webp",after:path+"-after.webp",beforeLabel:compare.before,afterLabel:compare.after}]:[]),
    {kind:"heading",text:"Try it in "+area},
    {kind:"text",text:example},
  ];
}

/** One editorial record owns the film, its accessible reading version and its worked example. */
export const workspacePosts:JournalPost[]=(workspaceGuides as Guide[]).map(guide=>{
  const {slug,title,date,lead,area,action="",example,check,alt}=guide;
  const path=JOURNAL_MEDIA+"/workspace-films/"+slug;
  return {
    slug,title,date,lead,kind:"Guide",area,thumb:path+"-thumb.webp",...(guide.steps?{loop:path+"-3.mp4"}:{}),
    blocks:guide.steps?studioGuide(guide,path):[
      {kind:"figure",wide:true,src:path+".webp",video:path+".mp4",film:true,alt,
        caption:area+" · Illustrated with CreativeField clips. The example below is a brief to try. Tools vary by setup."},
      {kind:"heading",text:"In "+area},
      {kind:"text",text:action},
      {kind:"heading",text:"Try this"},
      {kind:"text",text:example},
      {kind:"heading",text:"What to look for"},
      {kind:"text",text:check},
    ],
  };
});

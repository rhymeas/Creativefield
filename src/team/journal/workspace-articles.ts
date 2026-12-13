import {workspaceGuides} from "./workspace-list";
import {JOURNAL_MEDIA,type JournalPost} from "./types";

/** One editorial record owns the film, its accessible reading version and its worked example. */
export const workspacePosts:JournalPost[]=workspaceGuides.map(guide=>{
  const {slug,title,date,lead,area,action,example,check,alt}=guide;
  const path=JOURNAL_MEDIA+"/workspace-films/"+slug;
  return {
    slug,title,date,lead,kind:"Guide",thumb:path+"-thumb.webp",
    blocks:[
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

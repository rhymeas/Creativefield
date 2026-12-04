import {type ReactNode} from "react";
import {LayoutGrid,MessageSquare,Workflow} from "lucide-react";
import {HoverPreview,SegmentedTabs} from "./index";

/* HoverPreview (rule 87) for the #ds showcase: a mode switch whose points show their clip under the mouse.
   In its own file so Showcase.tsx does not grow past its size. */

type SectionFrame=(props:{title:string;children:ReactNode})=>ReactNode;
const N="/examples/nav/";

export function HoverPreviewDemos({Section}:{Section:SectionFrame}){
  return <Section title="HoverPreview (rule 87): rest the mouse on a menu point to see what it opens">
    <HoverPreview previews={{
      studio:{clip:`${N}studio.mp4`,title:"Studio",text:"Every tool on its own screen."},
      simple:{clip:`${N}simple.mp4`,title:"Simple",text:"Say what you want in a chat."},
      canvas:{clip:`${N}canvas.mp4`,title:"Canvas",text:"Pictures and steps on an endless board."},
    }}>
      <SegmentedTabs label="Workspace mode (showcase)" quiet value="studio" onChange={()=>{}} items={[{id:"studio",label:"Studio",icon:<LayoutGrid size={15}/>},{id:"simple",label:"Simple",icon:<MessageSquare size={15}/>},{id:"canvas",label:"Canvas",icon:<Workflow size={15}/>}]}/>
    </HoverPreview>
  </Section>;
}

import {useState,type ReactNode} from "react";
import {Folder,Image as ImageIcon,MessageSquare,Plus,Sparkles,SquarePen,Video} from "lucide-react";
import {Button,CommandBar,GenerateButton,Hero,IconButton,ItemList,ListItem,Panel,PanelSection,Pill,ProgressRing,PromptField,ReferenceTray,ResultTile,SearchField,SegmentedTabs,ThreadLayout,ThreadTurn,ThreadView,Thumb,ThumbGrid,Toolbar,UsageMeter} from "./index";

/* Simple mode (rule 80) for the #ds showcase: the sidebar list, a chat with two turns, and a new chat.
   In its own file so Showcase.tsx does not grow past its size. */

type SectionFrame=(props:{title:string;children:ReactNode})=>ReactNode;
const STILL="/examples/landing/jump.webp";

export function SimpleModeDemos({Section}:{Section:SectionFrame}){
  return <>
    <Section title="Simple mode (rule 80): ThreadLayout compose (input column, results, run strip), ThreadView, ThreadTurn · one column on phones"><div className="ds-thread-demo"><ComposeDemo/></div></Section>
    <Section title="Canvas home: ThreadLayout with a sidebar of projects, ItemList compact · list above the content on phones"><div className="ds-thread-demo"><ChatDemo/></div></Section>
    <Section title="Simple mode, new chat: Hero question above the free input"><div className="ds-thread-demo"><ThreadView label="New chat" input={<DemoInput/>}
      empty={<Hero title="What do you want to make?" text="Describe a scene, a character, a mood or a style."/>}/></div></Section>
    {/* A top-bar part kept here so Showcase.tsx does not grow. */}
    <Section title="Performance meter (rule 85): UsageMeter, opt-in in the account menu"><div style={{display:"flex",justifyContent:"flex-end",alignItems:"flex-end",minHeight:360}}>
      <UsageMeter summary="GPU 10.8/24 · RAM 31/64 GB" note="Peaks of the whole computer while each workflow ran here, other programs included."
        sections={[{title:"This computer",rows:[{id:"gpu",name:"NVIDIA GeForce RTX 4090",detail:"ComfyUI holds 9.1 GB",value:"10.8 of 24 GB"},{id:"ram",name:"System RAM",value:"31 of 64 GB"}]},
          {title:"What workflows used here",rows:[{id:"up",name:"Upscale to 2K, creative",detail:"5 runs · median 26 s · ComfyUI's own 14.2 GB",value:"GPU 20.6 of 24 · RAM 33 GB"}],empty:"Shown after a workflow's first run"}]}/></div></Section>
  </>;
}

function ComposeDemo(){
  const [kind,setKind]=useState<"image"|"video">("image"),[text,setText]=useState("A lighthouse in a storm");
  const column=<Panel header={<Toolbar><Button variant="ghost"><MessageSquare size={14}/>Harbour film</Button></Toolbar>} footer={<GenerateButton/>}>
    <SegmentedTabs block label="What to make" value={kind} onChange={setKind} items={[{id:"image",label:"Image",icon:<ImageIcon size={16}/>},{id:"video",label:"Video",icon:<Video size={16}/>}]}/>
    <ReferenceTray label="Pictures" max={4}><Thumb numbered src={STILL} label="@Image 1" badge="1" onActivate={()=>undefined} onRemove={()=>undefined}/></ReferenceTray>
    <PromptField label="Prompt" placeholder="Describe the scene you imagine" value={text} onChange={setText}/>
  </Panel>;
  const strip=<ThumbGrid columns={1} label="Jump to a run"><Thumb mini src={STILL} label="Lighthouse in a storm" onActivate={()=>undefined}/><Thumb mini src={STILL} label="The keeper" onActivate={()=>undefined}/></ThumbGrid>;
  return <ThreadLayout compose sidebar={column} rail={strip}><ThreadView label="Chat">
    <ThreadTurn id="ds-demo-turn" title="Lighthouse in a storm" prompt="A lighthouse in a storm" meta={["Picture model","24 s"]}><ResultTile caption="Result"><img src={STILL} alt="Result"/></ResultTile></ThreadTurn>
  </ThreadView></ThreadLayout>;
}

function DemoInput(){
  const [text,setText]=useState(""),[mode,setMode]=useState<"auto"|"image"|"video">("auto");
  return <CommandBar inline label="Describe the result" placeholder="Describe a picture or a clip" value={text} onChange={setText}
    mode={{value:mode,onChange:setMode,items:[{id:"auto",label:"Auto",icon:<Sparkles size={16}/>},{id:"image",label:"Image",icon:<ImageIcon size={16}/>},{id:"video",label:"Video",icon:<Video size={16}/>}]}}
    chips={<Pill quiet aria-label="Add a reference image" title="Add a reference image" onClick={()=>undefined}><Plus size={14}/></Pill>}
    submitLabel="Generate image" submitText="Generate" onSubmit={()=>setText("")}/>;
}

function ChatDemo(){
  const [open,setOpen]=useState(true),[q,setQ]=useState("");
  const sidebar=<>
    <Button variant="secondary"><SquarePen size={14}/>New chat</Button>
    <SearchField label="Search chats" value={q} onChange={setQ} placeholder="Search chats"/>
    <PanelSection label="Projects" meta={<IconButton label="New project"><Plus size={14}/></IconButton>}>
      <ItemList compact label="Projects">
        <ListItem icon={<Folder size={14}/>} title="Harbour film" expanded={open} onClick={()=>setOpen(!open)} detailId="ds-demo-chats">
          <ItemList compact label="Chats in Harbour film">
            <ListItem icon={<MessageSquare size={14}/>} title="Ferry at dusk, rain on the deck" selected onClick={()=>undefined}/>
            <ListItem icon={<MessageSquare size={14}/>} title="Lighthouse keeper portraits" status={<ProgressRing spin label="Working"/>} onClick={()=>undefined}/>
          </ItemList>
        </ListItem>
        <ListItem icon={<Folder size={14}/>} title="Studio tests" onClick={()=>undefined}/>
      </ItemList>
    </PanelSection>
  </>;
  return <ThreadLayout sidebar={sidebar}>
    <ThreadView label="Ferry at dusk" input={<DemoInput/>}>
      <ThreadTurn title="A freckled woman waits on the ferry deck at dusk" prompt="A freckled woman in a yellow bomber jacket waits on the ferry deck at dusk, rain on the railing, soft window light, film still" meta={["FLUX 3 Klein","24 s"]}>
        <ResultTile><img src={STILL} alt="Ferry deck at dusk"/></ResultTile>
      </ThreadTurn>
      <ThreadTurn title="Same moment, she turns towards the lighthouse" prompt="Same moment, she turns towards the lighthouse" meta={["Fibo 2 Edit","31 s"]}
        references={<Thumb mini src={STILL} label="Reference"/>} actions={<Button variant="ghost">Use as reference</Button>}>
        <ResultTile><img src={STILL} alt="She turns towards the lighthouse"/></ResultTile>
      </ThreadTurn>
    </ThreadView>
  </ThreadLayout>;
}

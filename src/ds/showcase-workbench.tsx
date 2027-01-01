import {useState,type ReactNode} from "react";
import {Box,Clapperboard,Download,Info,MousePointer2,Pipette,Plus,Redo2,Rotate3d,Sparkles,SquareDashed,StickyNote,Undo2,WandSparkles} from "lucide-react";
import {IconButton,ItemList,ListItem,RenameText,Meta,PillMenu,PromptField,WorkbenchBar,WorkbenchBlock,WorkbenchCorner,WorkbenchDivider,WorkbenchFar,WorkbenchFrame,WorkbenchFolder,WorkbenchPreview,WorkbenchMedia,WorkbenchMenu,WorkbenchNote,WorkbenchText,WorkbenchSketch,WorkbenchNoteColors,WorkbenchMaskOverlay,WorkbenchTip,WorkbenchAspectGrid,WorkbenchRow,WorkbenchStage,WorkbenchSwatch,WorkbenchTool,WorkbenchToolbar,WorkbenchWires,WorkbenchEdgeHints,type WorkbenchView,type NoteColor} from "./index";
import {QrCode} from "./QrCode";
import {PhoneLink} from "./PhoneLink";
import {MaterialTray,TrayShelf} from "./MaterialTray";
/** A mug-like part (a body and a ring handle) for the wrapped glitter. */
const PART_MASK="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='220'%3E%3Crect width='320' height='220' fill='black'/%3E%3Crect x='96' y='40' width='112' height='150' rx='14' fill='white'/%3E%3Ccircle cx='212' cy='112' r='34' fill='none' stroke='white' stroke-width='14'/%3E%3C/svg%3E";

/* The Workbench (rule 81) for the #ds showcase: a picture wired into a Modify block, its result to the right,
   swatches, a note, the tool bar and the + handle menu. In its own file so Showcase.tsx does not grow. */
type SectionFrame=(props:{title:string;children:ReactNode})=>ReactNode;
const STILL="/examples/landing/jump.webp";
function paintPart(canvas:HTMLCanvasElement){
  canvas.width=320;canvas.height=220;
  const ctx=canvas.getContext("2d")!;
  ctx.beginPath();ctx.roundRect(96,40,112,150,14);ctx.fill();
  ctx.beginPath();ctx.arc(212,112,34,0,Math.PI*2);ctx.lineWidth=14;ctx.stroke();
}

export function WorkbenchDemos({Section}:{Section:SectionFrame}){
  return <Section title="Workbench canvas (rule 81): WorkbenchStage, WorkbenchBar, WorkbenchFrame, WorkbenchFar, WorkbenchBlock, WorkbenchWires, WorkbenchMenu, WorkbenchNote, WorkbenchText, WorkbenchSketch, WorkbenchSketchPad, WorkbenchNoteColors, WorkbenchMaskOverlay, WorkbenchTip, WorkbenchAspectGrid, WorkbenchSwatch, WorkbenchFloat, WorkbenchEdgeHints, QrCode (Upload from phone), MaterialTray (the material library), TrayShelf (folded trays and the person's own boxes)"><div className="ds-wb-demo"><Demo/></div></Section>;
}

function Demo(){
  const [view,setView]=useState<WorkbenchView>({x:40,y:90,zoom:.8}),[selected,setSelected]=useState("p1"),[prompt,setPrompt]=useState("Render @1 in brushed aluminium, studio light"),[menu,setMenu]=useState(false),[noteColor,setNoteColor]=useState<NoteColor>("mint"),[aspect,setAspect]=useState("16:9 (Widescreen)"),[size,setSize]=useState("4");
  return <WorkbenchStage label="Workbench demo" view={view} onView={setView} onBackgroundPointerDown={()=>setSelected("")}
    overlay={<>
      <EdgeHintsDemo/>
      <WorkbenchCorner place="top-left"><Meta>Running shoe</Meta></WorkbenchCorner>
      <WorkbenchCorner place="top"><WorkbenchBar label="Tools">
        <WorkbenchTool label="Insert" shortcut="I" active={menu} onClick={()=>setMenu(m=>!m)}><Plus size={16}/></WorkbenchTool><WorkbenchDivider/>
        <WorkbenchTool label="Select" active={!menu} onClick={()=>setMenu(false)}><MousePointer2 size={16}/></WorkbenchTool>
        <WorkbenchTool label="Note" shortcut="N" onClick={()=>undefined}><StickyNote size={16}/></WorkbenchTool>
        <WorkbenchTool label="Section" shortcut="Shift + S" onClick={()=>undefined}><SquareDashed size={16}/></WorkbenchTool><WorkbenchDivider/>
        <WorkbenchTool label="Undo" onClick={()=>undefined}><Undo2 size={16}/></WorkbenchTool><WorkbenchTool label="Redo" onClick={()=>undefined}><Redo2 size={16}/></WorkbenchTool>
      </WorkbenchBar></WorkbenchCorner>
      <WorkbenchCorner place="top-right"><PillMenu label={`${Math.round(view.zoom*100)}%`} name="Zoom" items={[{id:"in",label:"Zoom in"},{id:"out",label:"Zoom out"}]} onPick={()=>undefined}/></WorkbenchCorner>
      {menu&&<WorkbenchMenu at={{x:260,y:64}} label="Insert" tiles onClose={()=>setMenu(false)} onPick={()=>setMenu(false)}
        rows={[{id:"upload",label:"Upload a file",shortcut:"I"}]}
        items={[{id:"create",label:"Create",icon:<Sparkles size={16}/>},{id:"modify",label:"Modify",icon:<WandSparkles size={16}/>},{id:"view",label:"New view",icon:<Rotate3d size={16}/>},{id:"extract",label:"Extract",icon:<Pipette size={16}/>},{id:"make3d",label:"Make 3D",icon:<Box size={16}/>},{id:"animate",label:"Animate",icon:<Clapperboard size={16}/>}]}/>}
    </>}>
    <WorkbenchWires wires={[{id:"w1",from:{x:320,y:110},to:{x:420,y:92},awake:selected==="p1"||selected==="b1"},{id:"w2",from:{x:740,y:110},to:{x:820,y:110},active:true}]} onRemove={()=>undefined}/>
    <WorkbenchFrame x={0} y={0} w={320} h={220} name="Shoe sketch" meta="1600 × 1100" label="Picture" selected={selected==="p1"} onPointerDown={()=>setSelected("p1")}
      plus={{label:"Connect to a block",onPointerDown:()=>undefined}}
      toolbar={<WorkbenchToolbar label="Picture tools"><IconButton label="Details" onClick={()=>undefined}><Info size={16}/></IconButton><IconButton label="Download" onClick={()=>undefined}><Download size={16}/></IconButton></WorkbenchToolbar>}>
      <WorkbenchMedia kind="image" src={STILL} label="Shoe sketch"/>
    </WorkbenchFrame>
    <WorkbenchFrame x={420} y={0} w={320} h={300} kind="block" label="Modify" selected={selected==="b1"} onPointerDown={()=>setSelected("b1")}>
      <WorkbenchBlock icon={<WandSparkles size={16}/>} title="Modify" about="Change a picture with words; more pictures guide it" facts="Fibo 2.0 · 1 MP · 1:1"
        meta="Fibo 2.0 · 1 MP" inputs={[{key:"p1",kind:"image",src:STILL,name:"@1 Shoe sketch",onActivate:()=>setSelected("p1"),onRemove:()=>undefined,mention:{label:"@1",onInsert:()=>setPrompt(old=>`${old}${old&&!old.endsWith(" ")?" ":""}@1 `)}}]}
        prompt={<PromptField compact label="Modify" placeholder="Describe your changes" value={prompt} tokens={["@1"]} onChange={setPrompt}/>}
        send={{label:"Generate",onSend:()=>undefined,missing:prompt.trim()?null:"Describe your changes",missingTone:"info"}}>
        <WorkbenchRow label="Aspect ratio"><WorkbenchAspectGrid label="Aspect ratio" value={aspect} options={["Same as Picture 1","1:1 (Square)","2:3 (Portrait Photo)","3:2 (Photo)","9:16 (Portrait Widescreen)","16:9 (Widescreen)","21:9 (Ultrawide)"]} onChange={setAspect}/></WorkbenchRow>
        <WorkbenchRow label="Resolution"><WorkbenchAspectGrid label="Resolution" value={size} onChange={setSize} options={[{value:"1",label:"1K",hint:"fastest"},{value:"2",label:"1.5K"},{value:"4",label:"2K"},{value:"4k",label:"4K",hint:"upscaled, slower"}]}/></WorkbenchRow>
      </WorkbenchBlock>
    </WorkbenchFrame>
    <WorkbenchFrame x={820} y={-220} w={320} h={185} kind="block" label="Modify (worker offline)" selected={selected==="b2"} onPointerDown={()=>setSelected("b2")}>
      <WorkbenchBlock icon={<WandSparkles size={16}/>} title="Modify" about="Change a picture with words; more pictures guide it"
        inputs={[{key:"p1",kind:"image",src:STILL,name:"@1 Shoe sketch"}]}
        prompt={<PromptField compact label="Modify" placeholder="Describe your changes" value="Render in brushed aluminium" onChange={()=>undefined}/>}
        send={{label:"Generate",onSend:()=>undefined,missing:"Fibo 2.0 cannot run because ComfyUI is not answering. Start it, then try again",missingTone:"error"}}/>
    </WorkbenchFrame>
    <WorkbenchFrame x={820} y={0} w={320} h={220} name="Result" label="Result" selected={selected==="r1"} onPointerDown={()=>setSelected("r1")}><WorkbenchMedia kind="image" src={STILL} label="Result"/><WorkbenchMaskOverlay mask={paintPart} preview={{texture:"/examples/journal/canvas-mode/thumb.webp"}} at={{x:.5,y:.45}} label="Preview · Drop on this part"/></WorkbenchFrame>
    {/* A part being worked on: the dot glitter wraps around the part (crowded and flatter where it turns away), the light rises. */}
    <WorkbenchFrame x={0} y={410} w={320} h={220} name="Working on a part" label="Generating"><WorkbenchMedia kind="image" src={STILL} label="Generating"/><WorkbenchMaskOverlay mask={PART_MASK} photo={STILL} pending stage={{text:"Applying leather · ~15 s",onCancel:()=>undefined}}/></WorkbenchFrame>
    {["#d9d4c7","#3b3f44","#c46a2b"].map((color,index)=><WorkbenchFrame key={color} x={820+index*90} y={250} w={72} h={96} kind="swatch" label={color}><WorkbenchSwatch color={color}/></WorkbenchFrame>)}
    <WorkbenchFrame x={0} y={260} w={220} h={120} kind="note" label="Note"><WorkbenchNote value="Keep the sole thin; try a darker lace." onChange={()=>undefined}/></WorkbenchFrame>
    <WorkbenchFrame x={240} y={260} w={160} h={120} kind="note" label="Note"><WorkbenchNote value="Mint: ask about the cork." color="mint" onChange={()=>undefined}/></WorkbenchFrame>
    <WorkbenchFrame x={0} y={-80} w={320} h={50} kind="text" label="Text"><WorkbenchText value="Sneaker study, round 2" onChange={()=>undefined}/></WorkbenchFrame>
    {/* Sketch strokes (P): drawn in world space; WorkbenchSketchPad is the surface that draws them while the tool is on. */}
    <WorkbenchSketch paths={[{d:"M360 -70Q400 -110 440 -70Q480 -30 520 -70",width:3},{d:"M370 -40L510 -40",width:3}]}/>
    {/* Material library: one tile saved, one being saved (the moving stack); a carried picture turns it into a drop place. */}
    <WorkbenchFrame x={940} y={480} w={300} h={70} label="Material library"><MaterialTray items={[{id:"a",name:"Cognac leather",src:"/examples/journal/canvas-mode/thumb.webp",dragData:"{}"},{id:"b",name:"Brushed brass",src:STILL,dragData:"{}",folder:"Metals"},{id:"c",name:"Copper",src:STILL,dragData:"{}",folder:"Metals",extracting:true}]} saving={1} onRename={()=>undefined} onMove={()=>undefined} onReorder={()=>undefined}/></WorkbenchFrame>
    <WorkbenchFrame x={940} y={570} w={300} h={70} label="Material library, receiving"><MaterialTray items={[]} receiving/></WorkbenchFrame>
    {/* The shelf: the material tray and the person's own boxes; hovering it eases a + box out above (2026-12-10). */}
    <WorkbenchFrame x={940} y={660} w={420} h={60} label="Shelf (hover: + above)"><TrayShelf onCreate={()=>undefined}><MaterialTray items={[{id:"a",name:"Cognac leather",src:"/examples/journal/canvas-mode/thumb.webp",dragData:"{}"},{id:"b",name:"Brushed brass",src:STILL,dragData:"{}"}]}/>
      <MaterialTray label="Moodboard" keepEmpty items={[{id:"c",name:"Street",src:STILL,dragData:"{}"}]} onRenameTray={()=>undefined} onDeleteTray={()=>undefined}/><MaterialTray label="Box 2" keepEmpty items={[]}/></TrayShelf></WorkbenchFrame>
    {/* Upload from phone: PhoneLink is the compact dialog's card (QR tile, one line, status, previews of what arrived). */}
    <WorkbenchFrame x={1220} y={0} w={300} h={420} label="Upload from phone"><PhoneLink url="http://192.168.1.20:8790/u/EXAMPLEexampleEXAMPLEexample12" state="arrived" count={2} previews={["/examples/journal/canvas-mode/thumb.webp","/examples/journal/canvas-mode/thumb.webp"]} note="The link works for 15 minutes and closes with this window."/></WorkbenchFrame>
    <WorkbenchFrame x={940} y={300} w={150} h={150} label="Upload from phone"><QrCode value="http://192.168.1.20:8790/u/EXAMPLEexampleEXAMPLEexample12" label="Example phone link" size={150}/></WorkbenchFrame>
    <WorkbenchFrame x={620} y={300} w={290} h={150} label="Feature tip"><WorkbenchTip title="Material drop" text="Drag a material picture onto a part of another picture; let go and only that part takes it." onClose={()=>undefined}/></WorkbenchFrame>
    {/* Rename in place (rule 84): a row's pencil on hover; a name double-clicked. */}
    <WorkbenchFrame x={-560} y={200} w={260} h={110} label="Rename in place"><ItemList compact label="Boards"><ListItem title="Lamp studies" onClick={()=>undefined} onRename={()=>undefined}/></ItemList><Meta><RenameText value="Ferry look" label="Rename board" onRename={()=>undefined}/></Meta></WorkbenchFrame>
    {/* A board seen small (Canvas home cards): its latest pictures on the dotted ground. */}
    <WorkbenchFrame x={-560} y={-20} w={260} h={195} label="Board preview"><WorkbenchPreview label="Lamp studies: its latest pictures" srcs={[STILL,"/examples/journal/canvas-mode/thumb.webp",STILL]}/></WorkbenchFrame>
    {/* Groups (Ctrl+G): a grey outline with a folder in the name chip; folded, a small folder that double-click opens. */}
    <WorkbenchFrame x={-260} y={-20} w={220} h={180} kind="section" group="open" name="Lamp studies" label="Lamp studies"><span/></WorkbenchFrame>
    <WorkbenchFrame x={-260} y={220} w={200} h={150} kind="section" group="folded" name="Materials" label="Materials"><WorkbenchFolder count={6}/></WorkbenchFrame>
    {/* Seen from far (zoomed out under ~128 px a card): a block and a 3D card keep only their icon and title. */}
    <WorkbenchFrame x={-560} y={380} w={320} h={220} kind="block" far label="Modify, seen from far"><WorkbenchFar icon={<WandSparkles size={16}/>} title="Modify"/></WorkbenchFrame>
    <WorkbenchFrame x={-220} y={380} w={220} h={220} far label="3D card, seen from far"><WorkbenchFar icon={<Box size={16}/>} title="Lamp"/></WorkbenchFrame>
    <WorkbenchFrame x={420} y={300} w={170} h={40} label="Note colours"><WorkbenchToolbar label="Note tools"><WorkbenchNoteColors value={noteColor} onChange={setNoteColor}/></WorkbenchToolbar></WorkbenchFrame>
  </WorkbenchStage>;
}

/** WorkbenchEdgeHints: two results out of view, one still being made (right) and one just made (below). */
function EdgeHintsDemo(){
  const [size,setSize]=useState({w:0,h:0});
  return <div ref={el=>{if(el&&(el.clientWidth!==size.w||el.clientHeight!==size.h))setSize({w:el.clientWidth,h:el.clientHeight});}} style={{position:"absolute",inset:0,pointerEvents:"none"}}>
    <div style={{pointerEvents:"auto"}}>{size.w>0&&<WorkbenchEdgeHints size={size} onGo={()=>undefined} targets={[
      {id:"g",label:"Generating",box:{x:size.w+400,y:size.h*0.35,w:320,h:320}},{id:"n",label:"New result",box:{x:size.w*0.6,y:size.h+300,w:320,h:240}}]}/>}</div>
  </div>;
}

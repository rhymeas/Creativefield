import {useRef,useState,type DragEvent,type ReactNode} from "react";
import {AudioLines,Box,Clapperboard,Footprints,Image as ImageIcon,LayoutPanelTop,Plus,Scissors,Sparkles,Video,WandSparkles} from "lucide-react";
import {ASSET_DRAG,AnnotationEditor,Badge,CommandBar,Pill,PillMenu,Thumb,ThumbGrid,chooseDeviceFiles,ModelMark} from "../../ds";
import type {ImageAnnotation} from "../../image/annotations";
import {insertMention,referenceMention} from "./references";
import {contextualIntent,intentLabel,type IntentOverride,type IntentTarget} from "./router";
import "./intent-dock.css";

const actions: Record<Exclude<IntentTarget,"unknown">,string> = {
  image: "Generate image",
  "image-edit": "Open Image Edit",
  video: "Open Create Video",
  motion: "Open Motion Control",
  edit: "Open Edit Area",
  trim: "Open Trim Video",
  storyboard: "Open Storyboard",
  audio: "Open Audio",
  "3d": "Open 3D",
};

/** The mode menu: Auto, then every function the free input can do, in this order; only the ready ones are offered (rule 26). */
const MODES: Array<{id: Exclude<IntentTarget,"unknown">; icon: ReactNode}> = [
  {id: "image", icon: <ImageIcon size={16}/>},
  {id: "video", icon: <Video size={16}/>},
  {id: "image-edit", icon: <WandSparkles size={16}/>},
  {id: "edit", icon: <Clapperboard size={16}/>},
  {id: "motion", icon: <Footprints size={16}/>},
  {id: "trim", icon: <Scissors size={16}/>},
  {id: "storyboard", icon: <LayoutPanelTop size={16}/>},
  {id: "audio", icon: <AudioLines size={16}/>},
  {id: "3d", icon: <Box size={16}/>},
];

export function IntentDock({
  value,
  onChange,
  onSubmit,
  available,
  busy,
  reference,
  referenceError,
  onReferenceFile,
  onReferenceAsset,
  onRemoveReference,
  references,
  onRemoveOne,
  onAnnotate,
  imageWorkspace,
  videoWorkspace,
  inline,
  generates,
  note,
  model,
  mode,
  onMode,
  placeholder="Describe the scene you imagine",
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (target: Exclude<IntentTarget, "unknown">) => void;
  available: Record<Exclude<IntentTarget, "unknown">, boolean>;
  busy?: boolean;
  reference?: {src:string;name:string};
  referenceError?: string;
  onReferenceFile?: (file:File)=>void;
  onReferenceAsset?: (id:string)=>void;
  onRemoveReference?: ()=>void;
  /** Several pictures (the Simple chat): each named @Image n, removable and annotatable; a click puts its name in the words. */
  references?: Array<{id:string;src:string;name:string;boxes:ImageAnnotation[]}>;
  onRemoveOne?: (id:string)=>void;
  onAnnotate?: (id:string,boxes:ImageAnnotation[])=>void;
  imageWorkspace?: boolean;
  videoWorkspace?: boolean;
  /** In the flow of its column (the Simple chat) instead of floating over the page. */
  inline?: boolean;
  /** What the assistant understood, or the one question it has, shown where hints go. */
  note?: string;
  /** The model menu: the ready models that can take this request (first = the app's own choice) and the picked one. */
  model?: {value?: string; onChange: (id: string) => void; itemsFor: (target: IntentTarget) => Array<{id: string; label: string}>};
  /** The Auto / Image / Video choice, when the screen sets it (the chat's Animate picks Video). */
  mode?: IntentOverride;
  onMode?: (mode: IntentOverride) => void;
  /** Every ready target makes its result here (the Simple chat); Studio opens the tool for video and edits. */
  generates?: boolean;
  placeholder?: string;
}) {
  const input=useRef<HTMLTextAreaElement|null>(null);
  const mention=(index:number)=>{
    const field=input.current;
    const next=insertMention(value,referenceMention(index),field?.selectionStart,field?.selectionEnd);
    onChange(next.text);
    requestAnimationFrame(()=>{
      if(!field?.isConnected||field.value!==next.text)return;
      field.focus();
      field.setSelectionRange(next.caret,next.caret);
    });
  };
  const [own, setOwn] = useState<IntentOverride>("auto");
  const [annotating, setAnnotating] = useState<string|null>(null);
  const several = !!references && !!onRemoveOne, open = references?.find(item => item.id === annotating);
  const override = mode ?? own, setOverride = onMode ?? setOwn;
  const target = contextualIntent(value,override,!!reference,!!imageWorkspace,!!videoWorkspace);
  const known = target !== "unknown";
  /* Before any words, the menu offers the models of the picked function (or pictures, the usual start). */
  const models = model?.itemsFor(known ? target : override === "auto" ? "image" : override) ?? [];
  const ready = known && available[target];
  const blocked = known && !available[target];
  const drop=(event:DragEvent)=>{const id=event.dataTransfer.getData(ASSET_DRAG);const file=event.dataTransfer.files[0];if(!id&&!file)return;event.preventDefault();event.stopPropagation();if(id)onReferenceAsset?.(id);else if(file)onReferenceFile?.(file);};
  return <div onFocusCapture={event=>{if(event.target instanceof HTMLTextAreaElement&&event.target.closest('[role="search"]'))input.current=event.target;}} onDragOver={event=>{if(event.dataTransfer.types.includes(ASSET_DRAG)||event.dataTransfer.types.includes("Files"))event.preventDefault();}} onDrop={drop}>
  <CommandBar
    label="Describe the result"
    placeholder={placeholder}
    inline={inline}
    value={value}
    onChange={onChange}
    busy={busy}
    mode={{value: override, onChange: setOverride, items: [{id: "auto", label: "Auto", icon: <Sparkles size={16}/>}, ...MODES.filter(item => available[item.id] || item.id === override).map(item => ({id: item.id, label: intentLabel(item.id), icon: item.icon}))]}}
    chips={<>{onReferenceFile&&<Pill quiet aria-label={reference?"Replace the reference image":"Add a reference image"} title={reference?"Replace the reference image":"Add a reference image"} onClick={()=>void chooseDeviceFiles({accept:"image/png,image/jpeg,image/webp"}).then(([file])=>{if(file)onReferenceFile(file);})}><Plus size={14}/></Pill>}
      {models.length>1&&<PillMenu name="Model" icon={<ModelMark name={(models.find(item => item.id === model?.value) ?? models[0]).label} size="sm"/>} label={(models.find(item => item.id === model?.value) ?? models[0]).label} items={models.map(item => ({...item, icon: <ModelMark name={item.label} size="sm"/>}))} value={model?.value ?? models[0].id} onPick={id => model?.onChange(id)}/>}</>}
    submitLabel={ready&&generates ? `Generate ${intentLabel(target).toLowerCase()}` : ready ? reference&&target==="image"?"Open Image with reference":reference&&target==="video"?"Open Video with reference":actions[target as Exclude<IntentTarget,"unknown">] : "Describe what you want first"}
    submitText={!known||generates||target==="image"?"Generate":`Open ${intentLabel(target).toLowerCase()}`}
    submitDisabled={!ready}
    onSubmit={() => { if (ready) onSubmit(target as Exclude<IntentTarget,"unknown">); }}
    paste={onReferenceFile}
    above={several&&references!.length?<div className="cf-intent-references"><ThumbGrid compact label="Pictures for this request">{references!.map((item,index)=><Thumb key={item.id} numbered src={item.src} badge={<Badge>{index+1}</Badge>}
        label={`${referenceMention(index)} · ${item.name}${item.boxes.length?` · ${item.boxes.length} note${item.boxes.length>1?"s":""}`:""}`}
        onActivate={()=>mention(index)} onAnnotate={onAnnotate&&(()=>setAnnotating(item.id))} onRemove={()=>onRemoveOne!(item.id)}/>)}</ThumbGrid></div>
      :reference&&<div className="cf-intent-reference"><Thumb src={reference.src} label={reference.name} onRemove={onRemoveReference}/></div>}
    hint={referenceError||note||(blocked ? `No ready local workflow for ${intentLabel(target)}.` : undefined)}
  />
  {open&&onAnnotate&&<AnnotationEditor open src={open.src} initial={open.boxes} onClose={()=>setAnnotating(null)} onApply={boxes=>{onAnnotate(open.id,boxes);setAnnotating(null);}}/>}
  </div>;
}

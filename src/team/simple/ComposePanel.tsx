/* The Simple mode input column (rule 80): what to make, the pictures given, the words, the model's chips, then the
   model and Generate. Every part is a design-system one; this file only puts them in order. */
import {useRef,useState,type ClipboardEvent,type DragEvent,type ReactNode} from "react";
import {Box,Image as ImageIcon,Video} from "lucide-react";
import {ASSET_DRAG,AnnotationEditor,Badge,FieldNote,GenerateButton,Meta,ModelMark,Panel,PillMenu,PromptField,ReferenceTray,SegmentedTabs,Thumb,UploadSlot} from "../../ds";
import type {ImageAnnotation} from "../../image/annotations";
import {insertMention,referenceMention} from "../intent/references";
import "./compose.css";

export type ComposeKind="image"|"video"|"3d";
const KINDS={image:{label:"Image",icon:<ImageIcon size={16}/>},video:{label:"Video",icon:<Video size={16}/>},"3d":{label:"3D",icon:<Box size={16}/>}};
const ACCEPT="image/png,image/jpeg,image/webp";

export function ComposePanel({header,kinds,kind,onKind,value,onChange,onSubmit,busy,references,onFile,onAsset,onRemove,onAnnotate,error,suggestion,settings,more,models,model,onModel,estimate,placeholder}:{
  header:ReactNode;/** Only the kinds that work here. */kinds:ComposeKind[];kind:ComposeKind;onKind:(kind:ComposeKind)=>void;
  value:string;onChange:(value:string)=>void;onSubmit:()=>void;busy:boolean;
  references:Array<{id:string;name:string;src:string;boxes:ImageAnnotation[]}>;onFile:(file:File)=>void;onAsset:(id:string)=>void;onRemove:(id:string)=>void;onAnnotate:(id:string,boxes:ImageAnnotation[])=>void;
  error?:string;/** What the words ask for, or the assistant's answer: under the prompt. */suggestion?:ReactNode;/** The model's chips. */settings?:ReactNode;/** The "More" chip. */more?:ReactNode;
  models:Array<{id:string;label:string}>;model?:string;onModel:(id:string)=>void;estimate?:string;placeholder:string;
}){
  const prompt=useRef<HTMLTextAreaElement>(null),[annotating,setAnnotating]=useState<string|null>(null);
  const max=kind==="image"?4:1,shown=references.slice(0,max),open=references.find(item=>item.id===annotating);
  const chosen=models.find(item=>item.id===model)??models[0];
  const mention=(index:number)=>{
    const field=prompt.current,next=insertMention(value,referenceMention(index),field?.selectionStart,field?.selectionEnd);
    onChange(next.text);
    requestAnimationFrame(()=>{prompt.current?.focus();prompt.current?.setSelectionRange(next.caret,next.caret);});
  };
  const drop=(event:DragEvent)=>{const id=event.dataTransfer.getData(ASSET_DRAG),file=event.dataTransfer.files[0];if(!id&&!file)return;event.preventDefault();if(id)onAsset(id);else onFile(file);};
  const paste=(event:ClipboardEvent)=>{const file=[...event.clipboardData.files].find(item=>item.type.startsWith("image/"));if(!file||event.defaultPrevented)return;event.preventDefault();onFile(file);};
  const missing=kind==="3d"?(references.length?"":"Add a picture"):value.trim()?"":"Describe what you want first";
  return <><Panel header={header} footer={<div className="cf-compose__foot">
      {models.length>1?<PillMenu name="Model" align="left" icon={<ModelMark name={chosen.label} size="sm"/>} label={chosen.label} items={models.map(item=>({...item,icon:<ModelMark name={item.label} size="sm"/>}))} value={chosen.id} onPick={onModel}/>
        :chosen&&<Meta>{chosen.label}</Meta>}
      <GenerateButton busy={busy} estimate={estimate} aria-disabled={!!missing||undefined} disabledReason={missing||undefined} onClick={()=>{if(!missing&&!busy)onSubmit();}}/>
    </div>}>
    <div className="cf-compose" onDragOver={event=>{if(event.dataTransfer.types.includes(ASSET_DRAG)||event.dataTransfer.types.includes("Files"))event.preventDefault();}} onDrop={drop} onPaste={paste}
      onKeyDown={event=>{
        /* Enter sends from the prompt itself; Shift+Enter is a new line, and so is Enter in its larger editor. */
        if(event.key!=="Enter"||event.shiftKey||event.nativeEvent.isComposing||event.defaultPrevented||event.target!==prompt.current)return;
        event.preventDefault();if(!missing&&!busy)onSubmit();}}>
      {kinds.length>1&&<SegmentedTabs block label="What to make" value={kind} onChange={onKind} items={kinds.map(id=>({id,...KINDS[id]}))}/>}
      <ReferenceTray label={kind==="image"?"Pictures":"Picture"} max={max} onAssetDrop={onAsset} onFilesDrop={files=>onFile(files[0])}
        addSlot={<UploadSlot tile label="Add" hint="Drop, paste or choose a picture" accept={ACCEPT} onFile={file=>{if(file)onFile(file);}} onAsset={onAsset}/>}>
        {shown.map((item,index)=><Thumb key={item.id} numbered src={item.src} badge={<Badge>{index+1}</Badge>}
          label={`${referenceMention(index)} · ${item.name}${item.boxes.length?` · ${item.boxes.length} note${item.boxes.length>1?"s":""}`:""}`}
          onActivate={kind==="3d"?undefined:()=>mention(index)} onAnnotate={kind==="image"?()=>setAnnotating(item.id):undefined} onRemove={()=>onRemove(item.id)}/>)}
      </ReferenceTray>
      {error&&<FieldNote>{error}</FieldNote>}
      {kind==="3d"?<Meta>The picture becomes a textured 3D model.</Meta>
        :<PromptField textareaRef={prompt} label="Prompt" placeholder={placeholder} tokens={shown.map((_,index)=>referenceMention(index))} value={value} onChange={onChange}/>}
      {suggestion}
      {settings}
      {more}
    </div>
  </Panel>
  {open&&<AnnotationEditor open src={open.src} initial={open.boxes} onClose={()=>setAnnotating(null)} onApply={boxes=>{onAnnotate(open.id,boxes);setAnnotating(null);}}/>}
  </>;
}

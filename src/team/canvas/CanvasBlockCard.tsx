/** One Workbench block on the canvas (, design A with C's settings line): the wired pictures numbered in the
 *  prompt box with the words and the send arrow, then one line of facts that opens the few choices its model has. Every choice is read from the model's manifest; nothing here knows a model by name. */
import {Layers,PenLine,Shirt,BookmarkPlus,ArrowLeftRight,Box,Brush,Clapperboard,Droplet,FastForward,Film,ImagePlus,Palette,Rotate3d,Shuffle,Sparkles,WandSparkles,Smartphone,GalleryHorizontal} from "lucide-react";
import {memo,useRef,useState,type ReactNode} from "react";
import {insertReferenceMention} from "../prompt-reference";
import {IconButton,InlineSelect,WorkbenchAspectGrid,PromptField,SegmentedTabs,WorkbenchBlock,WorkbenchRow,type WorkbenchPorts} from "../../ds";
import {KeyframeSegment} from "../../ds/KeyframeStrip";
import type {CapabilityManifestV2,Control} from "../../capabilities/types";
import {KeyframesBody} from "./KeyframesCard";
import {ORIGINAL_FORMAT,videoFormats} from "./video-format";
import {ViewsBody} from "./ViewsBody";
import {CAMERA_MOVES,DRAWING_INFLUENCE,RENDER_FINISH,FORMS,MESH_DETAIL,MESH_DETAIL_NAMES,nearestSize,sizeSteps,sizeTag,blockControls,blockDef,blockViews,controlDefault,controlChoices,segmentPrompt,variateCount,type ExtractTab} from "./blocks";
import type {SavedStyle} from "./styles";
import type {BlockItem,BlockType,MediaItem} from "./board";
import {canRestore} from "./restoration";
import {SourceCredit} from "../workflow-info";
import {modelSelects} from "../model-option";
import {FOUR_K,nativeFourK} from "./four-k";
import {modelName,splitModelTitle} from "../../capabilities/model-names";

export const blockIcons:Record<BlockType,ReactNode>={
  create:<Sparkles size={16}/>,modify:<WandSparkles size={16}/>,swap:<Layers size={16}/>,tryon:<Shirt size={16}/>,render:<PenLine size={16}/>,style:<Brush size={16}/>,view:<Rotate3d size={16}/>,variate:<Shuffle size={16}/>,extract:<Palette size={16}/>,extend:<FastForward size={16}/>,
  make3d:<Box size={16}/>,animate:<Clapperboard size={16}/>,iterate:<Film size={16}/>,keyframes:<GalleryHorizontal size={16}/>,
};
export const extraIcons={upload:<ImagePlus size={16}/>,phone:<Smartphone size={16}/>,color:<Droplet size={16}/>};

const label=(value:string|number)=>typeof value==="number"?String(value):value.replace(/\s*\(.*\)$/,"");

export const CanvasBlockCard=memo(function CanvasBlockCard({block,inputs,thumb,models,model,missing,missingTone,problem,fix,busy,onChange,onSend,onFocusInput,onRemoveInput,onSwap,onReorderInputs,styles=[],onSaveStyle,onPorts,fourK=false,restorers=[]}:{
  restorers?:readonly CapabilityManifestV2[];
  /** Resolution offers 4K: the model's largest size, then the canvas upscaler (four-k.ts). */fourK?:boolean;
  /** Where its ports sit, for the wires. */onPorts?:(ports:WorkbenchPorts)=>void;
  /** Style: the workspace's saved styles, and saving the wired pictures as one. */styles?:SavedStyle[];onSaveStyle?:()=>void;
  /** Key frames with two pictures: swap start and end (⇄). */onSwap?:()=>void;
  /** Keyframes node: a keyframe dragged across the strip changes the order of the wired pictures. */onReorderInputs?:(from:number,to:number)=>void;
  block:BlockItem;inputs:MediaItem[];thumb:(item:MediaItem)=>string;
  /** The ready models for this block and its inputs, the router's choice first. */models:CapabilityManifestV2[];model?:CapabilityManifestV2;
  missing:string|null;missingTone?:"info"|"error";busy:boolean;
  /** What failed or is missing, on the card, and the way out on its button (block-alert.tsx). */problem?:ReactNode;fix?:{label:string;onClick:()=>unknown;busy?:boolean};
  onChange:(change:Partial<Pick<BlockItem,"prompt"|"params"|"model">>)=>void;onSend:()=>void;onFocusInput:(item:MediaItem)=>void;onRemoveInput?:(item:MediaItem)=>void;
}){
  const [open,setOpen]=useState(0);
  const segmentLength=Number(block.params.length??model?.controls.find(c=>c.id==="length")?.default??5);
  const def=blockDef(block.block),tab:ExtractTab=block.params.tab==="material"?"material":"color";
  const setParam=(id:string,value:string|number|boolean)=>onChange({params:{...block.params,[id]:value}});
  /* A card left on 4K after a switch to a model without it shows (and runs at) that model's default. */
  const valueOf=(control:Control)=>{const value=block.params[control.id]??controlDefault(block,control);return control.id==="megapixels"&&value===FOUR_K&&!fourK?control.default:value;};
  const usesModel=!(block.block==="extract"&&tab==="color");
  /* Key frames are pictures only: a clip wired in makes it Replace subject, a 3D card a Turntable. */
  const keyframes=inputs.every(item=>item.kind==="image");
  const views=block.block==="view"?blockViews(model):[];
  const promptShown=def.prompt!=="none"&&(block.block!=="extract"||tab==="material");
  /* A wired picture clicked puts its @n at the caret, the one way FotoField and Create image mention references. */
  const area=useRef<HTMLTextAreaElement>(null);
  const mention=(index:number)=>{const field=area.current,result=insertReferenceMention(block.prompt,field?.selectionStart??block.prompt.length,field?.selectionEnd??block.prompt.length,`@${index+1}`);
    onChange({prompt:result.value});requestAnimationFrame(()=>{area.current?.focus();area.current?.setSelectionRange(result.caret,result.caret);});};
  /* Key frames name their pictures Start, 2, 3, End. */
  const frameLabel=(index:number)=>block.block==="animate"&&inputs.length>1?(index===0?"Start":index===inputs.length-1?"End":String(index+1)):`@${index+1}`;
  /* Each input's role: key frames Start…End, a clip or 3D card by kind, else the main picture and its references. */
  const role=(item:MediaItem,index:number)=>block.block==="animate"&&keyframes&&inputs.length>1?frameLabel(index):item.kind==="video"?"Clip":item.kind==="model"?"3D card":block.block==="style"?"Style":block.block==="tryon"?(index===0?"Person":"Item"):index===0?"Main":"Reference";
  /* One line of facts in the header: the model and its first two quick choices (size, aspect, length…). */
  /* The settings line holds only the settings (the model is named beside the title): the model's quick choices and the block's own. */
  /* A saved style that trained once says so where its steps stood: it loads that LoRA instead of training (styles.ts). */
  const trained=block.block==="style"&&!!styles.find(style=>style.id===block.params.style)?.trained;
  const facts=blockControls(model).map(control=>{const value=valueOf(control);return value===undefined?undefined:control.id==="length"?`${value} s`:control.id==="megapixels"?(value===FOUR_K?"4K":block.block==="animate"?sizeTag(Number(value),[],false,true).label:sizeTag(nearestSize(Number(value),sizeSteps(controlChoices(control).map(Number))),[]).label):control.id==="strength"?`${Math.round(Number(value)*100)} %`:control.id==="train_steps"?(trained?"Trained":`${value} steps`):label(value as string|number);})
    .concat(block.block==="animate"&&block.params.camera?[CAMERA_MOVES.find(m=>m.id===block.params.camera)?.label]:[])
    .concat(block.block==="animate"&&block.params.format&&block.params.format!==ORIGINAL_FORMAT?[String(block.params.format)]:[]).filter(Boolean).join(" · ");
  const restoration=usesModel&&canRestore(model)&&!!(restorers.length||block.params.restoreWith);
  const active=restorers.find(m=>m.id===block.params.restoreWith);
  const formats=block.block==="animate"?videoFormats(model):[];
  return <WorkbenchBlock icon={blockIcons[block.block]} title={def.label} about={<>{def.line}{model?.credit?.usage&&<SourceCredit credit={model.credit}/>}{restoration&&restorers.map(r=><SourceCredit key={r.id} credit={r.credit}/>)}</>} facts={usesModel&&block.block!=="keyframes"?[facts,restoration&&active?.title].filter(Boolean).join(" · "):undefined} onPorts={onPorts}
    meta={usesModel&&model?splitModelTitle(model.title).model??modelName(model.title):undefined} metaTitle={usesModel&&model?model.title:undefined} problem={problem}
    inputs={inputs.map((item,index)=>({key:item.id,kind:item.kind==="model"?"model":item.kind==="video"?"video":"image",src:item.kind==="model"?undefined:thumb(item),
      name:`${frameLabel(index)} ${item.name??(item.kind==="model"?"3D model":item.kind==="video"?"Clip":"Picture")} (${role(item,index)})`,onActivate:()=>onFocusInput(item),
      onRemove:onRemoveInput?()=>onRemoveInput(item):undefined,
      mention:promptShown?{label:`@${index+1}`,onInsert:()=>mention(index)}:undefined}))}
    prompt={promptShown?<PromptField compact textareaRef={area} label={def.label} placeholder={def.placeholder} value={block.prompt}
      tokens={inputs.map((_,index)=>`@${index+1}`)} onChange={prompt=>onChange({prompt})}/>:undefined}
    body={block.block==="view"&&inputs.length?<ViewsBody block={block} inputs={inputs} views={views} onParam={setParam}/>:block.block==="keyframes"?<KeyframesBody block={block} inputs={inputs} model={model} thumb={thumb} onParams={params=>onChange({params})} onReorder={(from,to)=>onReorderInputs?.(from,to)} models={models}/>:undefined}
    send={{label:block.block==="animate"||block.block==="keyframes"?"Animate":block.block==="make3d"?"Make 3D":block.block==="extract"&&tab==="color"?"Extract colours":"Generate",onSend,busy,missing,missingTone,fix}}>
    {block.block==="extract"&&<SegmentedTabs label="Extract" quiet block value={tab} onChange={value=>setParam("tab",value)}
      items={[{id:"color",label:"Color"},{id:"material",label:"Material"}]}/>}
    {block.block==="variate"&&<>
      <SegmentedTabs label="Variate" quiet block value={block.params.tab==="form"?"form":"color"} onChange={value=>setParam("tab",value)}
        items={[{id:"color",label:"Color"},{id:"form",label:"Form"}]}/>
      {block.params.tab==="form"&&<WorkbenchRow label="Direction"><InlineSelect label="Direction" value={String(block.params.form??"organic")} onChange={value=>setParam("form",value)} options={FORMS.map(form=>({value:form.id,label:form.label}))}/></WorkbenchRow>}
      <WorkbenchRow label={block.params.tab==="form"?"Variations":"Colourways"}><InlineSelect label="Count" value={String(variateCount(block))} onChange={value=>setParam("count",Number(value))} options={[1,2,4].map(n=>({value:String(n),label:String(n)}))}/></WorkbenchRow>
    </>}
    {block.block==="view"&&inputs.some(item=>item.kind==="model")&&inputs.some(item=>item.kind==="image")&&<WorkbenchRow label="Subject"><InlineSelect label="Subject" value={String(block.params.subject??"object")} onChange={value=>setParam("subject",value)} options={[{value:"object",label:"Object"},{value:"person",label:"Person"}]}/></WorkbenchRow>}
    {block.block==="style"&&(styles.length>0||inputs.length>=2)&&<WorkbenchRow label="Style"><span className="cf-canvas__style">
      {styles.length>0&&<InlineSelect label="Style" value={String(block.params.style??"")} onChange={value=>setParam("style",value)} options={[{value:"",label:"These pictures"},...styles.map(style=>({value:style.id,label:style.name}))]}/>}
      {!block.params.style&&inputs.filter(item=>item.kind==="image").length>=2&&onSaveStyle&&<IconButton label="Save these pictures as a style" onClick={onSaveStyle}><BookmarkPlus size={14}/></IconButton>}
    </span></WorkbenchRow>}
    {block.block==="render"&&<WorkbenchRow label="Finish"><InlineSelect label="Finish" value={String(block.params.finish??"realistic")} onChange={value=>setParam("finish",value)} options={RENDER_FINISH.map(level=>({value:level.id,label:level.label}))}/></WorkbenchRow>}
    {block.block==="render"&&<WorkbenchRow label="Follow the drawing"><InlineSelect label="Follow the drawing" value={String(block.params.influence??"strict")} onChange={value=>setParam("influence",value)} options={DRAWING_INFLUENCE.map(level=>({value:level.id,label:level.label}))}/></WorkbenchRow>}
    {block.block==="animate"&&inputs.some(item=>item.kind==="model")&&inputs.some(item=>item.kind==="image")&&<WorkbenchRow label="Mode"><InlineSelect label="Mode" value={String(block.params.mode??"clip")} onChange={value=>setParam("mode",value)} options={[{value:"clip",label:"Clip"},{value:"turntable",label:"Turntable"}]}/></WorkbenchRow>}
    {block.block==="animate"&&inputs.some(item=>item.kind==="video")&&inputs.some(item=>item.kind==="image")&&<WorkbenchRow label="Mode"><InlineSelect label="Mode" value={block.params.mode==="clip"?"clip":"replace"} onChange={value=>setParam("mode",value)} options={[{value:"replace",label:"Replace subject"},{value:"clip",label:"Clip from the picture"}]}/></WorkbenchRow>}
    {block.block==="animate"&&inputs.length===1&&<WorkbenchRow label="Camera"><InlineSelect label="Camera" value={String(block.params.camera??"")} onChange={value=>setParam("camera",value)} options={CAMERA_MOVES.map(move=>({value:move.id,label:move.label}))}/></WorkbenchRow>}
    {formats.length>0&&<WorkbenchRow label="Format"><WorkbenchAspectGrid label="Format" value={String(block.params.format??ORIGINAL_FORMAT)} options={formats} onChange={value=>setParam("format",value)}/></WorkbenchRow>}
    {block.block==="animate"&&keyframes&&inputs.length===2&&onSwap&&<WorkbenchRow label="Frames"><IconButton label="Swap start and end" onClick={onSwap}><ArrowLeftRight size={14}/></IconButton></WorkbenchRow>}
    {block.block==="animate"&&keyframes&&inputs.length>=2&&<div>{inputs.slice(1).map((_,index)=><KeyframeSegment key={index} time={`${index*segmentLength}–${(index+1)*segmentLength}s`} title={`Segment ${index+1}`}
      summary={segmentPrompt(block,index)} open={open===index} onToggle={()=>setOpen(open===index?-1:index)}>
      <PromptField compact label={`Transition ${index+1}`} placeholder={block.prompt||"Describe this segment"} value={String(block.params[`segment_${index+1}`]??"")} onChange={value=>setParam(`segment_${index+1}`,value)}/>
    </KeyframeSegment>)}</div>}
    {/* Which ready model runs this block (the router's choice first); only when there is a choice. Key frames has its own. */}
    {usesModel&&block.block!=="keyframes"&&models.length>1&&<WorkbenchRow label="Model"><InlineSelect label="Model" value={model?.id??""} onChange={value=>onChange({model:value})} options={modelSelects(models)}/></WorkbenchRow>}
    {usesModel&&block.block!=="keyframes"&&blockControls(model).map(control=>{
      /* A native 4K size (Ideogram) is listed once, as the card's 4K choice, not also as "3.5K". */
      const fourKHere=fourK&&control.id==="megapixels",native=fourKHere?nativeFourK(model):undefined;
      const own=controlChoices(control).filter(choice=>native===undefined||Number(choice)!==native),sizes=own.map(Number),choices=fourKHere?[...own,FOUR_K]:own;if(choices.length<2)return null;
      const value=valueOf(control)??choices[0];
      /* Rows say what they set in plain words, whatever a model's manifest calls the control. */
      const detail=control.id in MESH_DETAIL,name=detail?"Mesh detail":control.id==="aspect_ratio"?"Aspect ratio":control.id==="megapixels"?"Resolution":control.id==="length"?control.label.replace(/\s*\(seconds\)$/i,""):control.label;
      /* Aspect ratio as tiles of their shape. */
      if(control.id==="aspect_ratio")return <WorkbenchRow key={control.id} label={name}><WorkbenchAspectGrid label={name} value={String(value)} options={choices.map(String)} onChange={next=>setParam(control.id,next)}/></WorkbenchRow>;
      /* Resolution as tags in the same grid: one click, every size in view; the hint is the tooltip. A picture's sizes
         are the steps 1K, 1.5K, 2K, 4K the model has, one tag each (user 2026-12-14); a clip's keep their own sizes. */
      if(control.id==="megapixels"){
        const clip=block.block==="animate",shown=clip?sizes:sizeSteps(sizes,fourKHere);
        const tags=[...shown.map(size=>({value:String(size),...sizeTag(size,shown,fourKHere,clip)})),...(fourKHere?[{value:FOUR_K,label:"4K",hint:native===undefined?"upscaled, slower":"slower"}]:[])];
        if(tags.length<2)return null;
        const picked=value===FOUR_K||(native!==undefined&&Number(value)===native)?FOUR_K:clip?String(value):String(nearestSize(Number(value),shown));
        return <WorkbenchRow key={control.id} label={name}><WorkbenchAspectGrid label={name} value={picked} options={tags}
          onChange={next=>setParam(control.id,next===FOUR_K?FOUR_K:typeof choices[0]==="number"?Number(next):next)}/></WorkbenchRow>;
      }
      return <WorkbenchRow key={control.id} label={name}><InlineSelect label={name} value={String(value)}
        onChange={next=>setParam(control.id,typeof choices[0]==="number"?Number(next):next)}
        options={choices.map(choice=>({value:String(choice),label:detail?MESH_DETAIL_NAMES[MESH_DETAIL[control.id].indexOf(Number(choice))]??String(choice):control.id==="length"?`${choice} s`:control.id==="strength"?`${Math.round(Number(choice)*100)} %`:control.id==="train_steps"?`${choice} steps`:label(choice)}))}/></WorkbenchRow>;
    })}
    {restoration&&<WorkbenchRow label="Restore"><InlineSelect label="Restore" value={String(block.params.restoreWith||"off")}
      options={[{value:"off",label:"Off"},...restorers.map(r=>({value:r.id,label:r.title+" · non-commercial"})),
        ...(!active&&block.params.restoreWith?[{value:String(block.params.restoreWith),label:"Unavailable · choose Off"}]:[])]}
      onChange={value=>setParam("restoreWith",value==="off"?"":value)}/></WorkbenchRow>}
  </WorkbenchBlock>;
});

/* A model as a choice in any picker: its normal name and its mark (src/capabilities/model-names.ts, DS `ModelMark`).
   Every model picker builds its entries here, so no screen shows a workflow title or a file id as a model. */
import {ModelMark} from "../ds";
import {modelName,splitModelTitle} from "../capabilities/model-names";

type Named={id:string;title:string;category?:string};
/** What a workflow does, from its manifest category, for titles that only name the model ("HyperFlow H3 Flash"). */
const TASKS:Record<string,string>={i2v:"Picture to video",t2v:"Text to video",flf2v:"First and last frame",t2i:"Text to image",i2i:"Image edit"};
/** For `TeamChoice` (value/label/note/icon). */
export const modelChoice=(m:Named,note?:string)=>({value:m.id,label:modelName(m.title),note,icon:<ModelMark name={modelName(m.title)} size="sm"/>});
/** For `InlineSelect` (value/label/icon). */
export const modelSelect=(m:Named)=>({value:m.id,label:modelName(m.title),icon:<ModelMark name={modelName(m.title)} size="sm"/>});
/** A whole `InlineSelect` list: a model listed twice (its camera-angles pack and its editor, New view 2026-12-12) adds
 *  what each entry does, "FLUX 3 Klein · camera angles", so no two entries read the same. */
export function modelSelects(models:readonly Named[]){
  const names=models.map(m=>modelName(m.title)),twice=new Set(names.filter((name,index)=>names.indexOf(name)!==index));
  return models.map((m,index)=>{
    const entry=modelSelect(m),{rest}=splitModelTitle(m.title);
    return twice.has(names[index])&&rest?{...entry,label:`${names[index]} · ${rest}`}:entry;
  });
}
/** For `PillMenu` items (id/label/icon). */
export const modelItem=(m:Named)=>({id:m.id,label:modelName(m.title),icon:<ModelMark name={modelName(m.title)} size="sm"/>});
/** A workflow as a choice: what it does as the label ("Text to video"), the model under it, the model's mark. */
export function workflowChoice(m:Named){
  const {model,rest}=splitModelTitle(m.title),name=modelName(m.title),task=model&&rest?rest[0].toUpperCase()+rest.slice(1):TASKS[m.category??""]??name;
  return {value:m.id,label:task,note:task===name?undefined:name,icon:<ModelMark name={name} size="sm"/>};
}

/* A model as a choice in any picker: its normal name and its mark (src/capabilities/model-names.ts, DS `ModelMark`).
   Every model picker builds its entries here, so no screen shows a workflow title or a file id as a model. */
import {ModelMark} from "../ds";
import {modelName,splitModelTitle} from "../capabilities/model-names";

type Named={id:string;title:string};
/** For `TeamChoice` (value/label/note/icon). */
export const modelChoice=(m:Named,note?:string)=>({value:m.id,label:modelName(m.title),note,icon:<ModelMark name={modelName(m.title)} size="sm"/>});
/** For `InlineSelect` (value/label/icon). */
export const modelSelect=(m:Named)=>({value:m.id,label:modelName(m.title),icon:<ModelMark name={modelName(m.title)} size="sm"/>});
/** For `PillMenu` items (id/label/icon). */
export const modelItem=(m:Named)=>({id:m.id,label:modelName(m.title),icon:<ModelMark name={modelName(m.title)} size="sm"/>});
/** A workflow as a choice: what it does as the label ("Text to video"), the model under it, the model's mark. */
export function workflowChoice(m:Named){
  const {model,rest}=splitModelTitle(m.title),name=modelName(m.title),task=model&&rest?rest[0].toUpperCase()+rest.slice(1):name;
  return {value:m.id,label:task,note:task===name?undefined:name,icon:<ModelMark name={name} size="sm"/>};
}

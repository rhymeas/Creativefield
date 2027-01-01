import {ownsOperation,type OperationGate} from "../operation-gate";
import {defaultModel,taskPacks} from "../../capabilities/tasks";

/** Fill an empty input without losing a draft or replacing a pending choice. */
export function intentPromptDraft<T extends {controls:Record<string,string|number|boolean>}>(draft:T,prompt:string,defaultPrompt:string):T {
  const old=String(draft.controls.prompt??"").trim();
  if(old&&old!==defaultPrompt.trim()&&old!==prompt)throw new Error("This draft already has a prompt. Clear it before using this request.");
  return {...draft,controls:{...draft.controls,prompt}};
}
export function intentReferenceDraft<T extends {inputs?:Record<string,string>;elementInputs?:Record<string,unknown>;controls:Record<string,string|number|boolean>}>(draft:T,port:string,assetId:string,prompt:string,defaultPrompt:string):T {
  if((draft.inputs?.[port]&&draft.inputs[port]!==assetId)||draft.elementInputs?.[port])throw new Error("This draft already has a source. Clear it before using this reference.");
  return {...intentPromptDraft(draft,prompt,defaultPrompt),inputs:{...draft.inputs,[port]:assetId}};
}
/** Pictures 2..n of the free input go into the model's other empty picture ports, in the manifest's order, so
 *  @Image n in the words is the n-th picture the model gets. Pictures past the free ports are left out. Pure. */
export function intentMoreReferences<T extends {inputs?:Record<string,string>}>(draft:T,ports:readonly {id:string;type:string}[],main:string,more:readonly string[]):T {
  const free=ports.filter(port=>port.type==="image"&&port.id!==main&&!draft.inputs?.[port.id]);
  const inputs={...draft.inputs};more.slice(0,free.length).forEach((assetId,index)=>{inputs[free[index]!.id]=assetId;});
  return {...draft,inputs};
}
/** Keep the active supported edit model when handing off an image reference; the edit models are the router's (image.edit),
 *  a pack its own manifest declares included, and the default follows the router's order. */
export function intentImageReferenceTarget<T extends {id:string;inputs:readonly {id:string;type:string}[]}>(ready:readonly T[],activeId?:string):T|undefined {
  const edits=taskPacks("image.edit",ready),supported=ready.filter(pack=>edits.includes(pack.id)&&pack.inputs.some(port=>port.id==="source_image"&&port.type==="image"));
  return supported.find(pack=>pack.id===activeId)??defaultModel("image.edit",supported,{ready:new Set(supported.map(pack=>pack.id))});
}
/** A late upload or lookup must not replace a newer selection or cross project boundaries. */
export function currentIntentReference(gate:OperationGate,epoch:number,scope:string,currentScope:string):boolean {
  return scope===currentScope&&ownsOperation(gate,epoch);
}

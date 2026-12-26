import type {ApiGraph} from "../workflow/build";

const linkedId=(value:unknown)=>Array.isArray(value)?String(value[0]):"";

/** Removes a node from a graph. With `through`, every input that read the node reads `through` instead. A node that fed
 *  the removed one and is now read by nothing (its model loader, say) goes too. */
export function removeNode(graph:ApiGraph,id:string,through?:unknown){
  const node=graph[id];
  if(!node)return;
  delete graph[id];
  if(through!==undefined)for(const other of Object.values(graph))for(const [field,value] of Object.entries(other.inputs))
    if(linkedId(value)===id)other.inputs[field]=through;
  for(const value of Object.values(node.inputs)){
    const source=linkedId(value);
    if(!source||!graph[source])continue;
    if(!Object.values(graph).some(other=>Object.values(other.inputs).some(input=>linkedId(input)===source)))delete graph[source];
  }
}

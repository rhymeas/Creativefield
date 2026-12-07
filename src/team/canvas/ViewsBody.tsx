/* New view's key choice on the card itself (user 2026-12-07: "why is the node's key feature hidden under the settings?"):
   Four views / One view (Eight for a 3D card), and with One view the angle. */
import {InlineSelect,SegmentedTabs,WorkbenchRow} from "../../ds";
import type {BlockItem,MediaItem} from "./board";
import {viewCount,viewCounts,type ViewCount} from "./view-set";

const NAMES:Record<ViewCount,string>={one:"One view",four:"Four views",eight:"Eight views"};
export function ViewsBody({block,inputs,views,onParam}:{block:BlockItem;inputs:readonly MediaItem[];views:Array<{id:string;label:string}>;onParam:(id:string,value:string)=>void}){
  const counts=viewCounts(inputs),count=viewCount(block,inputs);
  return <>
    {counts.length>1&&<SegmentedTabs label="Views" quiet block value={count} onChange={value=>onParam("views",value)} items={counts.map(id=>({id,label:NAMES[id]}))}/>}
    {count==="one"&&views.length>0&&<WorkbenchRow label="View"><InlineSelect label="View" value={String(block.params.view??views[0].id)} onChange={value=>onParam("view",value)} options={views.map(view=>({value:view.id,label:view.label}))}/></WorkbenchRow>}
  </>;
}

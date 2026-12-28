/* One family of pictures in the Simple chat (rule 80, user direction 2026-12-04): the first turn and every version made
   from it (versions.ts) show as one ThreadTurn; a row of small versions under the result switches which one is shown,
   and every action works on the one shown. A single turn looks as it always did. */
import {useState,type ReactNode} from "react";
import {Clapperboard,ImagePlus} from "lucide-react";
import {Badge,MediaToolbar,mediaQuickActions,MediaToolChooser,MediaViewer,MosaicGrid,MosaicTile,ThreadTurn,Thumb,ThumbGrid,useMediaEditor,type MediaAction,type MediaChooser,type MediaQuickStart} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {ProblemCard} from "../../ds/problem-card";
import {plainProblem} from "../problems";
import {modelName} from "../../capabilities/model-names";
import {assetThumbUrl,assetUrl,type Call,type Run,type Worker} from "../api";
import {renderTime} from "../RunDevelop";
import {activeRun} from "../state";
import {ContinueClip,ViewsFrom3D,pipelineActions} from "../canvas/PipelineActions";
import {MaterialDropTarget} from "./MaterialDropTarget";
import {shortTitle,turnOf,turnTitle} from "./threads";
import "./chat.css";
import type {Stack} from "./versions";

/** The editing row under a turn's picture: the full view's own toolbar (MediaToolbar): Edit, Open in and Download, and
 *  one "All actions" menu with the chat's own actions (`more`: Use as reference, Animate, the pipeline steps) and
 *  the full view's quick tools. Use as reference and Animate are the chat's own, so the app's are left out. */
function TurnTools({src,name,threadId,more}:{src:string;name:string;threadId?:string;more:MediaAction[]}){
  /* Runs started here (Upscale) are filed under this chat, so they arrive as its next turn. */
  const editor=useMediaEditor(),all=editor.tools?.({src,name,mediaType:"image",threadId});
  const tools=all&&{...all,reference:undefined,animate:undefined};
  const [busy,setBusy]=useState(false),[which,setWhich]=useState<MediaChooser|null>(null),[failed,setFailed]=useState<{title:string;raw:string;again:()=>Promise<void>|void}|null>(null),[opening,setOpening]=useState<MediaQuickStart|null>(null);
  /* A failure is named after the menu entry pressed, and "Try again" presses it again. */
  const run=async(action:()=>Promise<void>|void)=>{if(busy)return;setBusy(true);setFailed(null);try{await action();}catch(cause){
    const label=more.find(item=>item.onSelect===action)?.label;
    setFailed({title:label?`${label} did not work`:"The picture action did not work",raw:(cause as Error).message,again:action});}finally{setBusy(false);}};
  /* The full view's quick tools: Quick crop and Annotate open the full view here in that mode, Modify with AI goes to the editor. */
  const quick=mediaQuickActions({canAnnotate:!!editor.onEdit&&!!editor.canAnnotate,onStart:setOpening,
    onModify:editor.onEdit?()=>void run(()=>editor.onEdit!({src,name,mediaType:"image",intent:"modify"})):undefined});
  return <>
    <MediaViewer open={!!opening} opening={opening??undefined} src={src} name={name} mediaType="image" onClose={()=>setOpening(null)}/>
    <MediaToolbar tools={tools} mediaType="image" src={src} name={name} busy={busy} more={[...more,...quick]} onRun={action=>void run(action)} onChoose={setWhich}
      onEdit={editor.onEdit?()=>void run(()=>editor.onEdit!({src,name,mediaType:"image",intent:"edit"})):undefined}/>
    <MediaToolChooser tools={tools} which={which} onRun={action=>void run(action)} onClose={()=>setWhich(null)}/>
    {failed&&<ProblemCard title={failed.title} text={plainProblem(failed.raw).text} details={plainProblem(failed.raw).details} action={{label:"Try again",onClick:()=>run(failed.again)}} onDismiss={()=>setFailed(null)} dismissLabel="Close"/>}
  </>;
}

export type ChatContext={
  workspaceId:string;projectId?:string;threadId?:string;canEdit:boolean;canAnimate:boolean;call:Call;
  catalogue:CapabilityManifestV2[];ready:readonly CapabilityManifestV2[];workers:Worker[];titles:Record<string,string>;
  /** The Library tile of each run. */tileOf:Map<string,ReactNode>;
  useAsReference:(assetId:string)=>void;animate:(assetId:string)=>void;onSent:()=>void;onError:(message:string,title?:string)=>void;
  onStitching:(runId:string,on:boolean)=>void;
};

const pictureOf=(group:readonly Run[])=>group.find(run=>run.state==="succeeded"&&run.output_content_type?.startsWith("image/"))?.output_ids[0];

/** Where a turn stands on the page, for the run strip. */
export const turnAnchor=(runId:string)=>`cf-turn-${runId}`;

/** A stack of the chat's turns (`turns`, each a group of runs) shown as one turn. */
export function ChatStack({stack,turns,context}:{stack:Stack;turns:readonly Run[][];context:ChatContext}){
  const {workspaceId,projectId,threadId,canEdit,catalogue,titles}=context;
  /* The newest version shows unless the person picked another; a new version brings the newest back. */
  const [picked,setPicked]=useState<{index:number;of:number}|null>(null);
  const count=stack.turns.length,shown=picked&&picked.of===count?picked.index:count-1;
  const group=turns[stack.turns[shown]],first=group[0];
  const made=catalogue.find(m=>m.id===first.capability_id),turn=turnOf(first,made?.controls.find(c=>c.id==="prompt")?.default,made?.inputs);
  const picture=pictureOf(group);
  const clip=group.find(run=>run.state==="succeeded"&&run.output_content_type?.startsWith("video/"))?.output_ids[0];
  const mesh=group.find(run=>run.state==="succeeded"&&/^model\/|gltf|glb/.test(run.output_content_type??""));
  /* A few words from the text model (turn-titles.ts); until then the first phrase of the words asked; without words, the model. */
  const model=titles[first.capability_id]&&modelName(titles[first.capability_id]);
  const title=first.turn_title||shortTitle(turn.prompt)||model||"Result";
  const sent={call:context.call,workspaceId,catalogue,ready:context.ready,workers:context.workers,onSent:context.onSent,onError:context.onError};
  const versions=count>1?<ThumbGrid compact label="Versions">{stack.turns.map((index,n)=>{
    const version=turns[index],src=pictureOf(version),words=turnOf(version[0]).prompt;
    return <Thumb key={version[0].id} mini src={src?assetThumbUrl(workspaceId,src,160):undefined} badge={n+1} selected={n===shown}
      label={`Version ${n+1}${version[0].turn_title||words?`: ${version[0].turn_title||shortTitle(words)}`:""}`} onActivate={()=>setPicked({index:n,of:count})}/>;
  })}</ThumbGrid>:undefined;
  /* While it renders, the step running is the card's accent tag (top right), not a quiet fact under the title (user 2026-12-07). */
  const running=group.some(run=>activeRun(run.state))&&!!model;
  return <ThreadTurn id={turnAnchor(turns[stack.turns[0]][0].id)} title={title} prompt={turn.prompt} versions={versions}
    tag={running?<Badge tone="accent">{model}</Badge>:shown>0?<Badge tone="soft">Iteration {shown+1}</Badge>:undefined}
    meta={[title===model||running?undefined:model,renderTime(first)]}
    references={turn.references.length?turn.references.map(id=>{const video=turn.videos.includes(id);return <Thumb key={id} mini video={video} src={video?assetUrl(workspaceId,id):assetThumbUrl(workspaceId,id,160)} label={video?"Clip given":"Picture given"}/>;}):undefined}
    actions={canEdit&&picture?<TurnTools src={assetUrl(workspaceId,picture)} name={`${turnTitle(turn.prompt)||"picture"}.png`} threadId={threadId} more={[
      {id:"reference",label:"Use as reference",icon:<ImagePlus size={14}/>,onSelect:()=>context.useAsReference(picture)},
      ...(context.canAnimate?[{id:"animate",label:"Animate",icon:<Clapperboard size={14}/>,onSelect:()=>context.animate(picture)}]:[]),
      ...(projectId&&threadId?pipelineActions({...sent,assetId:picture,projectId,threadId}):[]),
    ]}/>:canEdit&&clip&&projectId&&threadId?<ContinueClip {...sent} assetId={clip} prompt={turn.prompt} projectId={projectId} threadId={threadId}/>
    :canEdit&&mesh&&projectId&&threadId?<ViewsFrom3D {...sent} assetId={mesh.output_ids[0]} pictureId={turn.references[0]} projectId={projectId} threadId={threadId}/>:undefined}>
    {/* The Library feed's own mosaic: one picture large in its own shape; several as even boxes, three in a row, two or four as two per row.
        Nothing made: the failed tile takes the turn's width, so its reason is not cut on a phone. */}
    {group.every(run=>run.state==="failed")?<div className="cf-chat-failed">{group.map(run=><div key={run.id}>{context.tileOf.get(run.id)}</div>)}</div>:<MosaicGrid label={`Results: ${turn.prompt.slice(0,60)}`} square={group.length>1} maxColumns={group.length===1?1:group.length===2||group.length===4?2:3}>
      {/* A result picture takes a material dropped on one of its parts (MaterialDropTarget). */}
      {group.map(run=><MosaicTile key={run.id} shape={run.output_aspect}>{canEdit&&projectId&&threadId&&run.state==="succeeded"&&run.output_content_type?.startsWith("image/")?<MaterialDropTarget assetId={run.output_ids[0]} call={context.call} workspaceId={workspaceId} projectId={projectId} threadId={threadId}
        ready={context.ready} workers={context.workers} onSent={context.onSent} onStitching={context.onStitching} onError={message=>context.onError(message,"The material was not applied")}>{context.tileOf.get(run.id)}</MaterialDropTarget>:context.tileOf.get(run.id)}</MosaicTile>)}
    </MosaicGrid>}
  </ThreadTurn>;
}

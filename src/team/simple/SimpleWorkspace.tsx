import {useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {Clapperboard,Folder,ImagePlus,MessageSquare,Plus,SquarePen} from "lucide-react";
import {Button,EmptyState,Hero,IconButton,ItemList,ListItem,MediaQuickTools,MediaToolbar,MediaToolChooser,MediaViewer,MosaicGrid,MosaicTile,Notice,PanelSection,ProblemBar,ProgressRing,SearchField,ThreadLayout,ThreadTurn,ThreadView,Thumb,useMediaEditor,type MediaChooser,type MediaQuickStart} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {assetUrl,postRun,workspacePath,type Asset,type Call,type Project,type Run,type User,type Worker,type Workspace} from "../api";
import {IntentDock} from "../intent/IntentDock";
import {chooseIntent,intentModelItems,intentModelsReady,type IntentModels} from "../intent/plan";
import {classifyIntent,type IntentOverride,type IntentTarget} from "../intent/router";
import {useIntentReference} from "../intent/useIntentReference";
import {notesInstruction} from "../intent/references";
import {rulesPlan,type IntentPlan} from "../intent/planner";
import {catalogueTitles} from "../job-queue";
import {renderTime} from "../RunDevelop";
import {TeamRuns} from "../TeamLibrary";
import {ExampleTiles} from "../ExampleTiles";
import {ContinueClip,PipelineActions,ViewsFrom3D} from "../canvas/PipelineActions";
import {MaterialDropTarget} from "./MaterialDropTarget";
import {resumeChatDrops} from "../canvas/drop-resume";
import {chatRunBodies,createThread,listThreads,renameThread,runsInChat,threadTitle,turnOf,turnsOf,turnTitle,type Thread} from "./threads";

type Target=Exclude<IntentTarget,"unknown">;
type Props={
  workspace:Workspace;call:Call;canEdit:boolean;authorized:boolean;user:User;version:number;
  projects:Project[];project?:Project;onProject:(id:string)=>void;onNewProject:()=>void;
  threadId?:string;catalogue:CapabilityManifestV2[];
  /** Ready models, as Studio's free input sees them. */
  models:IntentModels;workers:Worker[];
  /** Studio's free input: which targets are ready, and how a target that opens a tool is opened (with the text). */
  tools:Record<Target,boolean>;onTool:(target:Target,text:string,reference:Asset|null)=>void;
};

/** The editing row under a turn's picture: the full view's own toolbar (MediaToolbar) with the app's actions for this
 *  picture (Edit, Open in, Upscale, Download). Use as reference and Animate stay in the chat, so they are the chat's own. */
function TurnTools({src,name}:{src:string;name:string}){
  const editor=useMediaEditor(),all=editor.tools?.({src,name,mediaType:"image"});
  const tools=all&&{...all,reference:undefined,animate:undefined};
  const [busy,setBusy]=useState(false),[which,setWhich]=useState<MediaChooser|null>(null),[error,setError]=useState(""),[opening,setOpening]=useState<MediaQuickStart|null>(null);
  const run=async(action:()=>Promise<void>|void)=>{if(busy)return;setBusy(true);setError("");try{await action();}catch(cause){setError((cause as Error).message);}finally{setBusy(false);}};
  return <>
    {/* The full view's quick tools: Quick crop and Annotate open the full view here in that mode, Modify with AI goes to the editor. */}
    <MediaQuickTools busy={busy} canAnnotate={!!editor.onEdit&&!!editor.canAnnotate} onStart={setOpening}
      onModify={editor.onEdit?()=>void run(()=>editor.onEdit!({src,name,mediaType:"image",intent:"modify"})):undefined}/>
    <MediaViewer open={!!opening} opening={opening??undefined} src={src} name={name} mediaType="image" onClose={()=>setOpening(null)}/>
    <MediaToolbar tools={tools} mediaType="image" src={src} name={name} busy={busy} onRun={action=>void run(action)} onChoose={setWhich}
      onEdit={editor.onEdit?()=>void run(()=>editor.onEdit!({src,name,mediaType:"image",intent:"edit"})):undefined}/>
    <MediaToolChooser tools={tools} which={which} onRun={action=>void run(action)} onClose={()=>setWhich(null)}/>
    {error&&<Notice priority={30} title="That did not work" actions={<Button variant="secondary" onClick={()=>setError("")}>Dismiss</Button>}>{error}</Notice>}
  </>;
}

/** Brings the newest turn into view when one is added, as in any chat. */
function ScrollEnd({count}:{count:number}){
  const end=useRef<HTMLDivElement>(null);
  useEffect(()=>{end.current?.scrollIntoView({block:"end",behavior:"smooth"});},[count]);
  return <div ref={end}/>;
}

/** Simple mode (rule 80): projects as folders with their chats on the left, the open chat on the right, and Studio's
 *  free input under it. Nothing here is a second version of something: the results are the Library's own run tiles
 *  (`TeamRuns` with `thread`), the input is `IntentDock`, and every message is a normal run built by the shared
 *  request builders. A request that opens a tool opens it exactly as Studio's free input does. */
export function SimpleWorkspace({workspace,call,canEdit,authorized,user,version,projects,project,onProject,onNewProject,threadId,catalogue,models,workers,tools,onTool}:Props){
  const [q,setQ]=useState(""),[threads,setThreads]=useState<Thread[]>([]),[open,setOpen]=useState<Record<string,boolean>>({});
  const [text,setText]=useState(""),[mode,setMode]=useState<IntentOverride>("auto"),[busy,setBusy]=useState(false),[error,setError]=useState(""),[sent,setSent]=useState(0),[note,setNote]=useState(""),[model,setModel]=useState<string>();
  /* Material drops still being stitched (MaterialDropTarget): their raw frame is never shown, the turn lands stitched. */
  const [stitching,setStitching]=useState<ReadonlySet<string>>(new Set());
  const markStitching=useCallback((runId:string,on:boolean)=>setStitching(old=>{const next=new Set(old);if(on)next.add(runId);else next.delete(runId);return next;}),[]);
  /* Drops whose stitch never ran (the chat was left or the tab closed before it) finish now, hidden until stitched (drop-resume.ts,). */
  useEffect(()=>{
    if(!authorized||!canEdit)return;
    let live=true;
    resumeChatDrops({call,workspaceId:workspace.id,projectId:"",threadId:"",ready:[],workers:[]},(runId,on)=>{if(!live)return;markStitching(runId,on);if(!on)setSent(v=>v+1);});
    return()=>{live=false;};
  },[authorized,canEdit,call,workspace.id,markStitching]);
  /* Up to four pictures: pasted (Ctrl+V over or in the input), dropped or chosen; each is @Image n, removable and annotatable. */
  const intent=useIntentReference({workspaceId:workspace.id,projectId:project?.id,canCreate:canEdit,call,max:4}),reference=intent.reference;
  /* A retried send keeps its key and its new chat, so a lost answer never makes a second run or chat. */
  const pending=useRef<{key:string;thread?:Thread}|null>(null),declined=useRef(""),latest=useRef<string>();
  const titles=useMemo(()=>catalogueTitles(catalogue),[catalogue]);
  const thread=threads.find(item=>item.id===threadId),working=threads.some(item=>item.active);

  const loadThreads=useCallback(()=>listThreads(call,workspace.id,q).then(setThreads).catch(e=>setError((e as Error).message)),[call,workspace.id,q]);
  useEffect(()=>{if(!authorized)return;const timer=setTimeout(()=>void loadThreads(),q?250:0);return()=>clearTimeout(timer);},[loadThreads,authorized,q,sent]);
  /* While a chat has work running, the list is read again so its ring stops when the work is done. */
  useEffect(()=>{if(!authorized||!working)return;const timer=setInterval(()=>void loadThreads(),4000);return()=>clearInterval(timer);},[loadThreads,authorized,working]);
  /* Opening a chat of another project makes that project current, as choosing it in the top bar would. */
  useEffect(()=>{if(thread&&thread.project_id!==project?.id)onProject(thread.project_id);},[thread,project?.id,onProject]);
  useEffect(()=>{if(project)setOpen(old=>old[project.id]?old:{...old,[project.id]:true});},[project]);
  useEffect(()=>{intent.clear();setError("");pending.current=null;declined.current="";latest.current=undefined;},[threadId]); // eslint-disable-line react-hooks/exhaustive-deps

  /* A continuing chat ( Q2): when the words ask to change something ("replace the sky", "remove the car"),
     the newest picture of this chat rides along as the reference, shown above the input and removable. */
  useEffect(()=>{
    const id=latest.current;
    if(!id||reference||intent.uploading||declined.current===id)return;
    if(classifyIntent(text)==="edit")intent.fromAsset(id);
  },[text,reference]); // eslint-disable-line react-hooks/exhaustive-deps
  const removeReference=()=>{if(reference&&reference.id===latest.current)declined.current=reference.id;intent.clear();};
  const removeOne=(id:string)=>{if(id===latest.current)declined.current=id;intent.remove(id);};

  async function send(asked:Target){
    const words=text.trim();
    if(!project||!canEdit||busy||!words)return;
    let target=asked;
    /* Auto: the assistant reads the request first (the workspace's text model, the rules when there is none) and says
       what it will make, or asks its one question; the run below is the same either way. */
    if(mode==="auto"){
      setBusy(true);setNote("");
      const ready=(Object.keys(available) as Target[]).filter(id=>available[id]);
      const plan=await call<IntentPlan>(workspacePath(workspace.id,"intent-plan"),"POST",{text:words,targets:ready,hasPicture:!!reference}).catch(()=>rulesPlan(words,ready,!!reference));
      setBusy(false);
      if(plan.question){setNote(plan.question);return;}
      setNote(plan.reply);target=plan.target;
    }
    /* A change to the attached picture runs here in the chat, like any follow-up edit. */
    if(target==="image-edit"&&reference)target="image";
    const choice=chooseIntent(target,{...models,preferred:model},reference??undefined);
    if(!runsInChat(choice)){
      if(choice.kind==="missing"){setError(choice.reason??"No ready model can take this yet. Open Models in Studio to set one up.");return;}
      onTool(target,words,reference);return;
    }
    setBusy(true);setError("");
    try{
      const attempt=pending.current??={key:crypto.randomUUID()};
      const chat=thread??attempt.thread??(attempt.thread=await createThread(call,workspace.id,project.id,threadTitle(words)));
      const ids=intent.references.map(item=>item.id),asked=words+notesInstruction(ids,intent.notes);
      const bodies=chatRunBodies(choice,{text:asked,referenceId:reference?.id,moreReferenceIds:ids.slice(1),catalogue,workers,projectId:project.id,idempotencyKey:attempt.key,threadId:chat.id,seed:Math.floor(Math.random()*2147483647)});
      if(!bodies)throw new Error("No worker is ready for this model. Open Models in Studio to set it up.");
      for(const body of bodies)await postRun(call,workspace.id,body);
      pending.current=null;setText("");setMode("auto");intent.clear();setSent(v=>v+1);
      if(chat.id!==threadId)location.hash=`chat/${chat.id}`;
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }

  const ready=intentModelsReady(models,!!reference),canAnimate=intentModelsReady(models,true).video;
  const available={...tools,image:ready.image,video:ready.video};
  const input=project&&canEdit&&<IntentDock inline generates value={text} onChange={setText} onSubmit={target=>void send(target)} mode={mode} onMode={setMode}
    available={available} busy={busy||intent.uploading} note={note}
    model={{value:model,onChange:setModel,itemsFor:intentModelItems(models,reference??undefined)}}
    placeholder={thread?"Describe the next picture or clip, or what to change":"Describe the scene you imagine"}
    {...intent.dock} onRemoveReference={removeReference} onRemoveOne={removeOne} onAnnotate={intent.annotate}/>;

  /* The chat's turns: the Library's own tiles, grouped per message and laid out as short articles. */
  const arrange=(all:Array<{run:Run;tile:ReactNode}>)=>{
    const tiles=all.filter(item=>!stitching.has(item.run.id));
    const tileOf=new Map(tiles.map(item=>[item.run.id,item.tile]));
    latest.current=[...tiles].reverse().find(item=>item.run.state==="succeeded"&&item.run.output_content_type?.startsWith("image/"))?.run.output_ids[0];
    return <>{turnsOf(tiles.map(item=>item.run)).map(group=>{
      const first=group[0],made=catalogue.find(m=>m.id===first.capability_id),turn=turnOf(first,made?.controls.find(c=>c.id==="prompt")?.default,made?.inputs),picture=group.find(run=>run.state==="succeeded"&&run.output_content_type?.startsWith("image/"))?.output_ids[0];
      const clip=group.find(run=>run.state==="succeeded"&&run.output_content_type?.startsWith("video/"))?.output_ids[0];
      const mesh=group.find(run=>run.state==="succeeded"&&/^model\/|gltf|glb/.test(run.output_content_type??""));
      return <ThreadTurn key={first.id} title={turnTitle(turn.prompt)||titles[first.capability_id]||"Result"} prompt={turn.prompt}
        meta={[titles[first.capability_id],renderTime(first)]}
        references={turn.references.length?turn.references.map(id=>{const clip=turn.videos.includes(id);return <Thumb key={id} mini video={clip} src={assetUrl(workspace.id,id)} label={clip?"Clip given":"Picture given"}/>;}):undefined}
        actions={canEdit&&picture?<>
          <Button variant="ghost" onClick={()=>intent.fromAsset(picture)}><ImagePlus size={14}/>Use as reference</Button>
          {canAnimate&&<Button variant="ghost" onClick={()=>{intent.fromAsset(picture);setMode("video");}}><Clapperboard size={14}/>Animate</Button>}
          {project&&threadId&&<PipelineActions assetId={picture} catalogue={catalogue} ready={models.ready} workers={workers} call={call} workspaceId={workspace.id}
            projectId={project.id} threadId={threadId} onSent={()=>setSent(v=>v+1)} onError={setError}/>}
          <TurnTools src={assetUrl(workspace.id,picture)} name={`${turnTitle(turn.prompt)||"picture"}.png`}/>
        </>:canEdit&&clip&&project&&threadId?<ContinueClip assetId={clip} prompt={turn.prompt} catalogue={catalogue} ready={models.ready} workers={workers} call={call}
          workspaceId={workspace.id} projectId={project.id} threadId={threadId} onSent={()=>setSent(v=>v+1)} onError={setError}/>
        :canEdit&&mesh&&project&&threadId?<ViewsFrom3D assetId={mesh.output_ids[0]} pictureId={turn.references[0]} catalogue={catalogue} ready={models.ready} workers={workers} call={call}
          workspaceId={workspace.id} projectId={project.id} threadId={threadId} onSent={()=>setSent(v=>v+1)} onError={setError}/>:undefined}>
        {/* The Library feed's own mosaic: one picture large in its own shape; several as even boxes, three in a row, two or four as two per row. */}
        <MosaicGrid label={`Results: ${turn.prompt.slice(0,60)}`} square={group.length>1} maxColumns={group.length===1?1:group.length===2||group.length===4?2:3}>
          {/* A result picture takes a material dropped on one of its parts (MaterialDropTarget). */}
          {group.map(run=><MosaicTile key={run.id} shape={run.output_aspect}>{canEdit&&project&&threadId&&run.state==="succeeded"&&run.output_content_type?.startsWith("image/")?<MaterialDropTarget assetId={run.output_ids[0]} call={call} workspaceId={workspace.id} projectId={project.id} threadId={threadId}
            ready={models.ready} workers={workers} onSent={()=>setSent(v=>v+1)} onStitching={markStitching} onError={setError}>{tileOf.get(run.id)}</MaterialDropTarget>:tileOf.get(run.id)}</MosaicTile>)}
        </MosaicGrid>
      </ThreadTurn>;
    })}<ScrollEnd count={tiles.length}/></>;
  };

  const byProject=(id:string)=>threads.filter(item=>item.project_id===id);
  const searching=!!q.trim();
  const shown=searching?projects.filter(item=>byProject(item.id).length||item.name.toLowerCase().includes(q.trim().toLowerCase())):projects;
  const choose=(item:Project)=>{onProject(item.id);setOpen(old=>({...old,[item.id]:!(old[item.id]&&item.id===project?.id)}));};

  const sidebar=<>
    {canEdit&&project&&<ItemList compact label="Chat"><ListItem icon={<SquarePen size={14}/>} title="New chat" selected={!threadId} onClick={()=>{location.hash="chat";}}/></ItemList>}
    <SearchField label="Search chats" value={q} onChange={setQ} placeholder="Search chats"/>
    <PanelSection label="Projects" meta={canEdit?<IconButton label="New project" onClick={onNewProject}><Plus size={14}/></IconButton>:undefined}>
      <ItemList compact label="Projects">
        {shown.map(item=><ListItem key={item.id} icon={<Folder size={14}/>} title={item.name} selected={item.id===project?.id&&!threadId}
          status={byProject(item.id).some(chat=>chat.active)&&!open[item.id]?<ProgressRing spin label="Working"/>:undefined}
          expanded={!!open[item.id]||searching} onClick={()=>choose(item)} detailId={`cf-chats-${item.id}`}>
          <ItemList compact label={`Chats in ${item.name}`}>
            {byProject(item.id).map(chat=><ListItem key={chat.id} icon={<MessageSquare size={14}/>} title={chat.title} selected={chat.id===threadId}
              onRename={canEdit?title=>{const before=chat.title;setThreads(list=>list.map(t=>t.id===chat.id?{...t,title}:t));void renameThread(call,workspace.id,chat.id,title).catch(e=>{setThreads(list=>list.map(t=>t.id===chat.id?{...t,title:before}:t));setError((e as Error).message);});}:undefined}
              status={chat.active?<ProgressRing spin label="Working"/>:undefined} onClick={()=>{location.hash=`chat/${chat.id}`;}}/>)}
          </ItemList>
        </ListItem>)}
      </ItemList>
    </PanelSection>
  </>;

  return <ThreadLayout sidebar={sidebar}>
    <ProblemBar/>
    {error&&<Notice priority={40} title="The chat could not do that" actions={<Button variant="secondary" onClick={()=>setError("")}>Dismiss</Button>}>{error}</Notice>}
    <ThreadView label={thread?.title??"New chat"} input={input}
      empty={project
        ?<>{/* Three of the Library's examples, fanned above the question (hover: Recreate), then the start screen's own Hero. */}
          <div className="ds-thread__examples" aria-label="Examples"><ExampleTiles inMosaic kind="image" count={3}/></div>
          <Hero title="What do you want to make?" text="Describe a scene, a character, a mood or a style. Every picture and clip stays in this chat and in the Library."/>
        </>
        :<EmptyState stage title="Start with a project" text="Projects keep your chats and their results together." action={canEdit?<Button variant="primary" onClick={onNewProject}>New project</Button>:undefined}/>}>
      {project&&threadId&&<TeamRuns workspace={workspace} project={project} call={call} canEdit={canEdit} authorized={authorized} user={user}
        version={version+sent} titles={titles} thread={{id:threadId,arrange}}/>}
    </ThreadView>
  </ThreadLayout>;
}

import {useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {Folder,MessageSquare,Plus,SquarePen} from "lucide-react";
import {Button,EmptyState,Hero,IconButton,ItemList,ListItem,Notice,PanelSection,ProgressRing,SearchField,ThreadLayout,ThreadView} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {postRun,workspacePath,type Asset,type Call,type Project,type Run,type User,type Worker,type Workspace} from "../api";
import {IntentDock} from "../intent/IntentDock";
import {chooseIntent,intentModelItems,intentModelsReady,type IntentModels} from "../intent/plan";
import {classifyIntent,type IntentOverride,type IntentTarget} from "../intent/router";
import {useIntentReference} from "../intent/useIntentReference";
import {chatAnnotations,chatGuide,type GuideCache} from "./chat-annotations";
import {rulesPlan,type IntentPlan} from "../intent/planner";
import {catalogueTitles} from "../job-queue";
import {TeamRuns} from "../TeamLibrary";
import {ExampleTiles} from "../ExampleTiles";
import {ChatStack,type ChatContext} from "./ChatStack";
import {stacksOf} from "./versions";
import {isMaterialPrompt} from "../canvas/blocks";
import {resumeChatDrops} from "../canvas/drop-resume";
import {chatRunBodies,createThread,listThreads,renameThread,runsInChat,threadTitle,turnOf,turnsOf,type Thread} from "./threads";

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

/** Brings the newest turn into view when one is added, as in any chat. */
function ScrollEnd({count}:{count:number}){
  const end=useRef<HTMLDivElement>(null),opened=useRef(false);
  /* Opening a chat jumps to its end at once; a smooth run through a long chat swept past every picture and 3D model
     and loaded them all (perf check 2026-12-04). A new turn after that glides in. */
  useEffect(()=>{end.current?.scrollIntoView({block:"end",behavior:opened.current?"smooth":"instant"});if(count)opened.current=true;},[count]);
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
  const pending=useRef<GuideCache & {key:string;thread?:Thread}|null>(null),declined=useRef(""),latest=useRef<string>();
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
      const prepared=chatAnnotations(choice,words,intent.references.map(item=>item.id),intent.notes);
      const moreReferenceIds=prepared.guide
        ?[await chatGuide(call,workspace.id,project.id,prepared.guide,attempt),...prepared.others]
        :prepared.others;
      const bodies=chatRunBodies(choice,{text:prepared.text,referenceId:reference?.id,moreReferenceIds,catalogue,workers,projectId:project.id,idempotencyKey:attempt.key,threadId:chat.id,seed:Math.floor(Math.random()*2147483647)});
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
    /* Versions of one picture show as one stack (versions.ts); the newest stack is last, like any chat. */
    const turns=turnsOf(tiles.map(item=>item.run));
    const stacks=stacksOf(turns.map(group=>{
      const first=group[0],made=catalogue.find(m=>m.id===first.capability_id);
      const asked=turnOf(first,undefined,made?.inputs);
      return {references:asked.references,
        pictures:group.filter(run=>run.state==="succeeded"&&run.output_content_type?.startsWith("image/")).flatMap(run=>run.output_ids),
        makesPicture:!isMaterialPrompt(asked.prompt)&&(made?made.outputs.some(port=>port.type==="image"):!!first.output_content_type?.startsWith("image/")||/image/.test(first.capability_id))};
    }));
    const context:ChatContext={workspaceId:workspace.id,projectId:project?.id,threadId,canEdit,canAnimate,call,catalogue,ready:models.ready,workers,titles,tileOf,
      useAsReference:id=>intent.fromAsset(id),animate:id=>{intent.fromAsset(id);setMode("video");},onSent:()=>setSent(v=>v+1),onError:setError,onStitching:markStitching};
    return <>{stacks.map(stack=><ChatStack key={turns[stack.turns[0]][0].id} stack={stack} turns={turns} context={context}/>)}<ScrollEnd count={tiles.length}/></>;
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
    {error&&<Notice priority={40} title="The chat could not do that" actions={<Button variant="secondary" onClick={()=>setError("")}>Dismiss</Button>}>{error}</Notice>}
    <ThreadView label={thread?.title??"New chat"} input={input}
      empty={project
        ?<>{/* Three of the Library's examples, fanned above the question (hover: Recreate), then the start screen's own Hero. */}
          <div className="ds-thread__examples" aria-label="Examples"><ExampleTiles inMosaic kind="image" count={3}/></div>
          <Hero title="What do you want to make?" text="Describe a scene, a character, a mood or a style. Every picture and clip stays in this chat and in the Library."/>
        </>
        :<EmptyState stage title="Start with a project" text="Projects keep your chats and their results together." action={canEdit?<Button variant="primary" onClick={onNewProject}>New project</Button>:undefined}/>}>
      {project&&threadId&&<TeamRuns workspace={workspace} project={project} call={call} canEdit={canEdit} authorized={authorized} user={user} workers={workers}
        version={version+sent} titles={titles} thread={{id:threadId,arrange}}/>}
    </ThreadView>
  </ThreadLayout>;
}

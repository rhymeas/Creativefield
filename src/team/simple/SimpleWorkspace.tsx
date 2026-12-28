import {useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {AudioLines,Box,Clapperboard,Folder,Footprints,LayoutPanelTop,MessageSquare,Plus,Scissors,SquarePen,WandSparkles} from "lucide-react";
import {Button,Dialog,EmptyState,Hero,IconButton,ItemList,ListItem,Meta,PanelSection,ProgressRing,SearchField,ThreadLayout,ThreadTurn,ThreadView,Thumb,ThumbGrid,Toolbar} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {assetThumbUrl,workspacePath,type Asset,type Call,type Project,type Run,type User,type Worker,type Workspace} from "../api";
import {aboutTime} from "../RunDevelop";
import {pipelineSteps,runPipelineStep} from "../canvas/PipelineActions";
import {videoManifest} from "../video-request";
import {modelName} from "../../capabilities/model-names";
import {ComposePanel,type ComposeKind} from "./ComposePanel";
import {ComposeMore,ComposeSettings,carriedPicks,chosenControls} from "./ComposeSettings";
import {ProblemCard} from "../../ds/problem-card";
import {plainProblem} from "../problems";
import {isImageCapability} from "../workspace-menu";
import {gapFix} from "../canvas/gap-fix";
import {forgetCount,stillSignedIn,unsentKey,useUnsent,type Unsent} from "./unsent";
import {holdUnsaved,typedWords} from "../unsaved-work";
import {deliverMessage} from "./deliver";
import {UnsentTurn} from "./UnsentTurn";
import {chooseIntent,intentModelItems,intentModelsReady,type IntentModels,type RunSettings} from "../intent/plan";
import {classifyIntent,contextualIntent,intentLabel,type IntentTarget} from "../intent/router";
import {rulesPlan,type IntentPlan} from "../intent/planner";
import {useIntentReference} from "../intent/useIntentReference";
import {chatAnnotations,chatGuide,type GuideCache} from "./chat-annotations";
import {catalogueTitles} from "../job-queue";
import {TeamRuns} from "../TeamLibrary";
import {ExampleTiles} from "../ExampleTiles";
import {ChatStack,turnAnchor,type ChatContext} from "./ChatStack";
import {stacksOf} from "./versions";
import {isMaterialPrompt} from "../canvas/blocks";
import {resumeChatDrops} from "../canvas/drop-resume";
import {chatRunBodies,createThread,listThreads,renameThread,runsInChat,shortTitle,threadTitle,turnOf,turnsOf,type Thread} from "./threads";

type Target=Exclude<IntentTarget,"unknown">;
/** The functions that are not one of the three tabs: offered under the prompt when the words ask, and behind "More". */
const TOOLS:Array<{id:Target;label:string;icon:ReactNode}>=[
  {id:"image-edit",label:"Open Image Edit",icon:<WandSparkles size={14}/>},
  {id:"edit",label:"Open Edit Area",icon:<Clapperboard size={14}/>},
  {id:"motion",label:"Open Motion Control",icon:<Footprints size={14}/>},
  {id:"trim",label:"Open Trim Video",icon:<Scissors size={14}/>},
  {id:"storyboard",label:"Open Storyboard",icon:<LayoutPanelTop size={14}/>},
  {id:"audio",label:"Open Audio",icon:<AudioLines size={14}/>},
];
type Props={
  workspace:Workspace;call:Call;canEdit:boolean;authorized:boolean;user:User;version:number;
  projects:Project[];project?:Project;onProject:(id:string)=>void;onNewProject:()=>void;
  threadId?:string;catalogue:CapabilityManifestV2[];
  /** The server is not answering: no model can be asked about, and nothing is wrong with any of them. */offline?:boolean;
  /** Ready models, as Studio's free input sees them. */
  models:IntentModels;workers:Worker[];
  /** Studio's free input: which targets are ready, and how a target that opens a tool is opened (with the text). */
  tools:Record<Target,boolean>;onTool:(target:Target,text:string,reference:Asset|null)=>void;
};

/** The newest turn stands on top; one that is added while the person is further down is brought into view. */
function NewestMark({count}:{count:number}){
  const top=useRef<HTMLDivElement>(null),seen=useRef(0);
  useEffect(()=>{if(seen.current&&count>seen.current)top.current?.scrollIntoView({block:"nearest",behavior:"smooth"});seen.current=count;},[count]);
  return <div ref={top}/>;
}

type RailItem={id:string;label:string;src?:string};
/** Hands the runs the feed shows to the strip beside it. */
function RailReport({items,onItems}:{items:RailItem[];onItems:(items:RailItem[])=>void}){
  const key=JSON.stringify(items);
  useEffect(()=>{onItems(JSON.parse(key) as RailItem[]);},[key,onItems]);
  return null;
}

/** Simple mode (rule 80): the input column on the left, the open chat's results in the middle (newest first, grouped
 *  per run) and a strip of small pictures to jump through them. Chats and projects are one press away. Nothing here
 *  is a second version of something: the results are the Library's own run tiles (`TeamRuns` with `thread`), the input
 *  is `ComposePanel` of design-system parts, and every message is a normal run built by the shared request builders.
 *  3D runs the shared Make 3D step on the picture, or opens the 3D tool where only that can do it. */
export function SimpleWorkspace({workspace,call,canEdit,authorized,user,version,projects,project,onProject,onNewProject,threadId,catalogue,models,workers,tools,onTool,offline=false}:Props){
  const [q,setQ]=useState(""),[threads,setThreads]=useState<Thread[]>([]),[open,setOpen]=useState<Record<string,boolean>>({});
  const [text,setText]=useState(""),typed=useRef(""),[picked,setKind]=useState<ComposeKind>("image"),[busy,setBusy]=useState(false),[sent,setSent]=useState(0),[model,setModel]=useState<string>();
  /* "auto" lets the words decide (the assistant reads them on send); a tab pressed by hand fixes the kind. */
  const [mode,setMode]=useState<"auto"|ComposeKind>("auto"),[note,setNote]=useState("");
  /* Chips changed per kind: a model swap (a picture is added) carries over the values the next model offers. */
  const [picks,setPicks]=useState<Partial<Record<ComposeKind,RunSettings>>>({}),[usual,setUsual]=useState<string>(),[rail,setRail]=useState<RailItem[]>([]),[chats,setChats]=useState(false);
  typed.current=text;
  /* Animate fixes Video for its one message; a tab or a chip pressed by hand stays until "Let the words decide". */
  const animating=useRef(false),fixMode=(next:"auto"|ComposeKind)=>{animating.current=false;setMode(next);};
  /* 3D jobs on their way, per chat: the chat shows the turn while the subject is cut out and the model is started. */
  const [making,setMaking]=useState<Record<string,{picture:Asset;error?:string}>>({});
  useEffect(()=>holdUnsaved(typedWords(()=>typed.current)),[]);
  /* Material drops still being stitched (MaterialDropTarget): their raw frame is never shown, the turn lands stitched. */
  const [stitching,setStitching]=useState<ReadonlySet<string>>(new Set());
  const markStitching=useCallback((runId:string,on:boolean)=>setStitching(old=>{const next=new Set(old);if(on)next.add(runId);else next.delete(runId);return next;}),[]);
  /* Drops whose stitch never ran (the chat was left or the tab closed before it) finish now, hidden until stitched (drop-resume.ts,). */
  useEffect(()=>{
    if(!authorized||!canEdit)return;
    let live=true;
    const stop=resumeChatDrops({call,workspaceId:workspace.id,projectId:"",threadId:"",ready:[],workers:[]},(runId,on)=>{if(!live)return;markStitching(runId,on);if(!on)setSent(v=>v+1);});
    return()=>{live=false;stop();};
  },[authorized,canEdit,call,workspace.id,markStitching]);
  /* Up to four pictures: pasted (Ctrl+V over or in the input), dropped or chosen; each is @Image n, removable and annotatable. */
  const intent=useIntentReference({workspaceId:workspace.id,projectId:project?.id,canCreate:canEdit,call,max:4}),reference=intent.reference;
  /* Per message key: its new chat and its uploaded guide, so a second try makes neither twice. */
  const attempts=useRef(new Map<string,GuideCache & {thread?:Thread}>()),declined=useRef(""),latest=useRef<string>();
  /* What failed besides a message: named, with the press that does it again. A list that could not be read is its own. */
  const [failure,setFailure]=useState<{title:string;raw:string;retry?:()=>unknown}|null>(null),[listError,setListError]=useState("");
  const place=unsentKey(user.id,workspace.id,project?.id,threadId),{unsent,drop}=useUnsent(place);
  const titles=useMemo(()=>catalogueTitles(catalogue),[catalogue]);
  const thread=threads.find(item=>item.id===threadId),working=threads.some(item=>item.active);

  const loadThreads=useCallback(()=>{const since=forgetCount();return listThreads(call,workspace.id,q).then(list=>{stillSignedIn(since);setThreads(list);setListError("");},e=>setListError((e as Error).message));},[call,workspace.id,q]);
  useEffect(()=>{if(!authorized)return;const timer=setTimeout(()=>void loadThreads(),q?250:0);return()=>clearTimeout(timer);},[loadThreads,authorized,q,sent]);
  /* While a chat has work running, the list is read again so its ring stops when the work is done. */
  useEffect(()=>{if(!authorized||!working)return;const timer=setInterval(()=>void loadThreads(),4000);return()=>clearInterval(timer);},[loadThreads,authorized,working]);
  /* Opening a chat of another project makes that project current, as choosing it in the top bar would. */
  useEffect(()=>{if(thread&&thread.project_id!==project?.id)onProject(thread.project_id);},[thread,project?.id,onProject]);
  useEffect(()=>{if(project)setOpen(old=>old[project.id]?old:{...old,[project.id]:true});},[project]);
  useEffect(()=>{intent.clear();setFailure(null);setRail([]);setChats(false);if(animating.current)fixMode("auto");setNote("");declined.current="";latest.current=undefined;},[threadId]); // eslint-disable-line react-hooks/exhaustive-deps

  /* A continuing chat ( Q2): when the words ask to change something ("replace the sky", "remove the car"),
     the newest picture of this chat rides along as the reference, shown above the input and removable. */
  useEffect(()=>{
    const id=latest.current;
    if(!id||reference||intent.uploading||declined.current===id)return;
    if(classifyIntent(text)==="edit")intent.fromAsset(id);
  },[text,reference]); // eslint-disable-line react-hooks/exhaustive-deps
  /* The chat's own newest picture, once removed, does not come back by itself. */
  const removeOne=(id:string)=>{if(id===latest.current)declined.current=id;intent.remove(id);};

  /* Only the kinds that work here. A model that is missing or a ComfyUI that is off still takes the message: the chat
     answers with the way on. */
  const every:IntentModels={images:catalogue.filter(isImageCapability),ready:catalogue};
  const ready=intentModelsReady(models,!!reference),exists=intentModelsReady(every,!!reference);
  const make3d=pipelineSteps({ready:models.ready,workers}).find(step=>step.type==="make3d");
  const kinds:ComposeKind[]=[...(ready.image||exists.image?["image" as const]:[]),...(ready.video||exists.video?["video" as const]:[]),...(make3d||tools["3d"]?["3d" as const]:[])];
  const read=contextualIntent(text,mode,!!reference,false,false);
  const wish=mode!=="auto"?mode:read==="image"||read==="video"?read:picked;
  const kind=kinds.includes(wish)?wish:kinds[0]??"image";
  const available:Record<Target,boolean>={...tools,image:ready.image||exists.image,video:ready.video||exists.video,"3d":tools["3d"]||!!make3d};
  const choice=kind==="3d"?undefined:chooseIntent(kind,{...models,preferred:model},reference??undefined);
  const chosen=choice&&"capability" in choice?choice.capability:undefined;
  const runs=chosen&&kind==="video"?videoManifest(chosen,catalogue).manifest:chosen;
  const settings=runs&&kind!=="3d"?carriedPicks(runs,picks[kind]??{}):{};
  /* A chip changed by hand fixes the kind, so the assistant cannot turn four pictures into something else. */
  const pick=(next:RunSettings)=>{if(kind==="3d")return;setPicks(old=>({...old,[kind]:next}));fixMode(kind);};
  const modelList=kind==="3d"?(make3d?[{id:make3d.model!.id,label:modelName(make3d.model!.title)}]:[]):intentModelItems(models,reference??undefined)(kind);
  /* How long a run with these settings usually takes here, from earlier finished runs. */
  const now=runs&&kind!=="3d"?chosenControls(runs,kind,settings).controls:{};
  const asked=!runs?"":new URLSearchParams({capabilityId:runs.id,...(kind==="video"&&now.quality!=null?{quality:String(now.quality)}:{}),...(kind==="video"&&now.length!=null?{length:String(now.length)}:{})}).toString();
  useEffect(()=>{
    let live=true;setUsual(undefined);
    if(asked&&authorized)void call<{estimate:{seconds:number}|null}>(workspacePath(workspace.id,`run-estimate?${asked}`)).then(body=>{if(live&&body.estimate)setUsual(aboutTime(body.estimate.seconds));},()=>{});
    return()=>{live=false;};
  },[asked,authorized,call,workspace.id]);

  /** 3D from the picture: the shared Make 3D step, filed under this chat. The chat is opened at once and shows the
   *  turn while the step runs (the cut-out can take a while); a try again stays in the same chat. */
  async function makeModel(picture:Asset,at?:string){
    if(!project||!canEdit||busy)return;
    if(!make3d){onTool("3d",picture.name,picture);return;}
    setFailure(null);
    let chatId=at??threadId;
    if(!chatId){
      setBusy(true);
      try{
        const chat=await createThread(call,workspace.id,project.id,threadTitle(picture.name));
        chatId=chat.id;setThreads(list=>[chat,...list]);location.hash=`chat/${chat.id}`;
      }catch(e){setFailure({title:"The 3D model did not start",raw:(e as Error).message,retry:()=>makeModel(picture)});return;}
      finally{setBusy(false);}
    }
    const id=chatId;
    if(making[id]&&!making[id].error)return;
    intent.clear();setMaking(old=>({...old,[id]:{picture}}));
    try{
      await runPipelineStep(make3d,picture.id,{catalogue,ready:models.ready,workers,call,workspaceId:workspace.id,projectId:project.id,threadId:id});
      setMaking(({[id]:_done,...rest})=>rest);setSent(v=>v+1);
    }catch(e){setMaking(old=>({...old,[id]:{picture,error:(e as Error).message}}));}
  }

  /** A tool, opened with the words and the picture; 3D with a picture runs here. */
  function openTool(target:Target){
    if(target==="3d"&&reference&&make3d)void makeModel(reference);else onTool(target,text.trim(),reference);
  }

  async function send(){
    if(kind==="3d"){if(reference)await makeModel(reference);return;}
    const words=text.trim();
    if(!project||!canEdit||busy||!words)return;
    let target:Target=mode==="auto"?kind:mode;
    /* Auto: the assistant reads the request first (the workspace's text model, the rules when there is none) and says
       what it will make, or asks its one question; the run below is the same either way. */
    if(mode==="auto"){
      setBusy(true);setNote("");
      const targets=(Object.keys(available) as Target[]).filter(id=>available[id]);
      const plan=await call<IntentPlan>(workspacePath(workspace.id,"intent-plan"),"POST",{text:words,targets,hasPicture:!!reference}).catch(()=>rulesPlan(words,targets,!!reference));
      setBusy(false);
      if(plan.question){setNote(plan.question);return;}
      setNote(plan.reply);target=plan.target;
    }
    /* A change to the attached picture runs here in the chat, like any follow-up edit. */
    if(target==="image-edit"&&reference)target="image";
    if(target==="3d"&&reference&&make3d){await makeModel(reference);return;}
    const choice=chooseIntent(target,{...models,preferred:model},reference??undefined);
    if(!runsInChat(choice)&&choice.kind!=="missing"){onTool(target,words,reference);return;}
    if(target==="image"||target==="video")setKind(target);
    const pictures=intent.references.slice(0,target==="image"?4:1);
    await deliver({words,target,model,key:crypto.randomUUID(),notes:intent.notes,...(target===kind&&settings.controls?{settings}:{}),
      pictures:pictures.map(({id,name,media_type,content_type})=>({id,name,media_type,content_type}))},workers,true);
  }

  /* Says which model a message that cannot run yet was for. */
  const wanted=(message:Unsent)=>{const choice=chooseIntent(message.target,{...every,preferred:message.model},message.pictures[0]);return "capability" in choice?choice.capability:undefined;};

  /** Sends one message (deliver.ts). What does not go out stays in the chat as the person's message (UnsentTurn). */
  async function deliver(message:Unsent,now:Worker[],composed=false){
    if(!project||!canEdit||busy)return;
    const [first]=message.pictures,ids=message.pictures.map(item=>item.id);
    const attempt=attempts.current.get(message.key)??{};attempts.current.set(message.key,attempt);
    /* Words typed while it was on its way are the next message: they stay. */
    const clear=()=>{if(composed&&typed.current.trim()===message.words){setText("");if(animating.current)fixMode("auto");intent.clear();}};
    const shown=(chatId:string|undefined)=>{
      const chat=attempt.thread;
      if(chatId&&chatId!==threadId){if(chat)setThreads(list=>list.some(item=>item.id===chat.id)?list:[chat,...list]);location.hash=`chat/${chatId}`;}
    };
    setBusy(true);setFailure(null);
    try{
      const result=await deliverMessage({message,call,workspaceId:workspace.id,from:place,chatId:thread?.id??attempt.thread?.id,
        place:chatId=>unsentKey(user.id,workspace.id,project.id,chatId),
        makeChat:async()=>(attempt.thread=await createThread(call,workspace.id,project.id,threadTitle(message.words))).id,
        build:async chatId=>{
          /* Away: no reason is kept, so the message is simply ready to send once the server is back. */
          if(offline)return "";
          const choice=chooseIntent(message.target,{...models,preferred:message.model},first);
          if(!runsInChat(choice)){const tool=wanted(message);return tool&&gapFix(tool,now,workspace.role==="admin")?"":(choice.kind==="missing"&&choice.reason)||"No ready model can take this yet. Set one up in Models.";}
          const prepared=chatAnnotations(choice,message.words,ids,message.notes);
          const moreReferenceIds=prepared.guide?[await chatGuide(call,workspace.id,project.id,prepared.guide,attempt),...prepared.others]:prepared.others;
          return chatRunBodies(choice,{text:prepared.text,referenceId:first?.id,moreReferenceIds,catalogue,workers:now,projectId:project.id,settings:message.settings,idempotencyKey:message.key,threadId:chatId,seed:Math.floor(Math.random()*2147483647)})
            ??"No worker is ready for this model. Open Models to set it up.";
        },onStays:clear});
      if(result.sent){attempts.current.delete(message.key);clear();setSent(v=>v+1);}
      shown(result.chatId);
    }finally{setBusy(false);}
  }

  const canAnimate=intentModelsReady(models,true).video;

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
      useAsReference:id=>intent.fromAsset(id),animate:id=>{intent.fromAsset(id);setMode("video");animating.current=true;},onSent:()=>setSent(v=>v+1),onError:(raw:string,title="The next step did not start")=>setFailure({title,raw}),onStitching:markStitching};
    const newest=[...stacks].reverse();
    /* The strip shows each run's result as a small copy (a clip's poster), else the picture it was made from. */
    const items=newest.map(stack=>{
      const group=turns[stack.turns[stack.turns.length-1]],made=group.find(run=>run.state==="succeeded"&&/^(image|video)\//.test(run.output_content_type??"")),asked=turnOf(group[0]);
      const small=made?.output_ids[0]??asked.references[0];
      return {id:turnAnchor(turns[stack.turns[0]][0].id),label:group[0].turn_title||shortTitle(asked.prompt)||"Result",...(small?{src:assetThumbUrl(workspace.id,small,160)}:{})};
    });
    return <><RailReport items={items} onItems={setRail}/>{newest.map(stack=><ChatStack key={turns[stack.turns[0]][0].id} stack={stack} turns={turns} context={context}/>)}</>;
  };

  function rename(chat:Thread,title:string){
    const named=(value:string)=>setThreads(list=>list.map(t=>t.id===chat.id?{...t,title:value}:t));
    named(title);setFailure(null);
    void renameThread(call,workspace.id,chat.id,title).catch(e=>{named(chat.title);setFailure({title:"The chat was not renamed",raw:(e as Error).message,retry:()=>rename(chat,title)});});
  }

  const byProject=(id:string)=>threads.filter(item=>item.project_id===id);
  const searching=!!q.trim();
  const shown=searching?projects.filter(item=>byProject(item.id).length||item.name.toLowerCase().includes(q.trim().toLowerCase())):projects;
  const choose=(item:Project)=>{onProject(item.id);setOpen(old=>({...old,[item.id]:!(old[item.id]&&item.id===project?.id)}));};

  const sidebar=<>
    {canEdit&&project&&<ItemList compact label="Chat"><ListItem icon={<SquarePen size={14}/>} title="New chat" selected={!threadId} onClick={()=>{setChats(false);location.hash="chat";}}/></ItemList>}
    <SearchField label="Search chats" value={q} onChange={setQ} placeholder="Search chats"/>
    <PanelSection label="Projects" meta={canEdit?<IconButton label="New project" onClick={()=>{setChats(false);onNewProject();}}><Plus size={14}/></IconButton>:undefined}>
      <ItemList compact label="Projects">
        {shown.map(item=><ListItem key={item.id} icon={<Folder size={14}/>} title={item.name} selected={item.id===project?.id&&!threadId}
          status={byProject(item.id).some(chat=>chat.active)&&!open[item.id]?<ProgressRing spin label="Working"/>:undefined}
          expanded={!!open[item.id]||searching} onClick={()=>choose(item)} detailId={`cf-chats-${item.id}`}>
          <ItemList compact label={`Chats in ${item.name}`}>
            {byProject(item.id).map(chat=><ListItem key={chat.id} icon={<MessageSquare size={14}/>} title={chat.title} selected={chat.id===threadId}
              onRename={canEdit?title=>rename(chat,title):undefined}
              status={chat.active?<ProgressRing spin label="Working"/>:undefined} onClick={()=>{location.hash=`chat/${chat.id}`;}}/>)}
          </ItemList>
        </ListItem>)}
      </ItemList>
    </PanelSection>
  </>;

  const header=<Toolbar end={canEdit&&project?<IconButton label="New chat" onClick={()=>{location.hash="chat";}}><SquarePen size={14}/></IconButton>:undefined}>
    <Button variant="ghost" onClick={()=>setChats(true)}>{working?<ProgressRing spin label="Working"/>:<MessageSquare size={14}/>}{thread?.title??"Chats"}</Button>
  </Toolbar>;
  /* Under the prompt: the tool the words ask for, or the assistant's answer. */
  const asksTool=mode==="auto"&&read!=="unknown"&&read!=="image"&&read!=="video"?read:undefined;
  const offered=asksTool&&available[asksTool]?asksTool:undefined;
  const suggestion=offered?<Button variant="ghost" onClick={()=>openTool(offered)}>{offered==="3d"?<><Box size={14}/>{reference&&make3d?"Make 3D":"Open 3D"}</>
      :<>{TOOLS.find(item=>item.id===offered)!.icon}{TOOLS.find(item=>item.id===offered)!.label}</>}</Button>
    :asksTool?<Meta>{`No ready local workflow for ${intentLabel(asksTool)}.`}</Meta>
    :note?<Meta>{note}</Meta>:undefined;
  const more=<ComposeMore settings={runs&&kind!=="3d"?{manifest:runs,kind,picks:settings,disabled:busy,onPicks:pick}:undefined}
    tools={TOOLS.filter(item=>available[item.id])} onTool={id=>openTool(id as Target)} onAuto={mode==="auto"?undefined:()=>fixMode("auto")}/>;
  const column=project&&canEdit
    ?<ComposePanel header={header} kinds={kinds} kind={kind} onKind={next=>{if(next!=="3d")setKind(next);fixMode(next);setNote("");}} suggestion={suggestion} more={more} value={text} onChange={setText} onSubmit={()=>void send()} busy={busy||intent.uploading}
      references={intent.dock.references} onFile={intent.fromFile} onAsset={intent.fromAsset} onRemove={removeOne} onAnnotate={intent.annotate} error={intent.dock.referenceError}
      settings={runs&&kind!=="3d"&&<ComposeSettings key={runs.id} manifest={runs} kind={kind} picks={settings} disabled={busy} onPicks={pick}/>}
      models={modelList} model={model} onModel={setModel} estimate={usual}
      placeholder={thread?"Describe the next picture or clip, or what to change":"Describe the scene you imagine"}/>
    :header;
  const job=threadId?making[threadId]:undefined;
  const strip=threadId&&rail.length>1?<ThumbGrid columns={1} label="Jump to a run">{rail.map(item=><Thumb key={item.id} mini src={item.src} label={item.label}
    onActivate={()=>document.getElementById(item.id)?.scrollIntoView({block:"start",behavior:"smooth"})}/>)}</ThumbGrid>:undefined;

  return <ThreadLayout compose sidebar={column} rail={strip}>
    {listError&&<ProblemCard tone="needs" title="Your chats could not be read" text={plainProblem(listError).text} details={plainProblem(listError).details} action={{label:"Try again",onClick:loadThreads}}/>}
    {failure&&<ProblemCard title={failure.title} text={plainProblem(failure.raw).text} details={plainProblem(failure.raw).details}
      action={failure.retry?{label:"Try again",onClick:failure.retry}:undefined} onDismiss={()=>setFailure(null)} dismissLabel="Close"/>}
    <Dialog open={chats} title="Chats" onClose={()=>setChats(false)}>{sidebar}</Dialog>
    <NewestMark count={rail.length+unsent.length}/>
    <ThreadView label={thread?.title??"New chat"}
      empty={project
        ?<>{/* Three of the Library's examples, fanned above the question (hover: Recreate), then the start screen's own Hero. */}
          <div className="ds-thread__examples" aria-label="Examples"><ExampleTiles inMosaic kind="image" count={3}/></div>
          <Hero title="What do you want to make?" text="Describe a scene, a character, a mood or a style. Every picture and clip stays in this chat and in the Library."/>
        </>
        :<EmptyState stage title="Start with a project" text="Projects keep your chats and their results together." action={canEdit?<Button variant="primary" onClick={onNewProject}>New project</Button>:undefined}/>}>
      {project&&[...unsent].reverse().map(message=><UnsentTurn key={message.key} unsent={message} tool={wanted(message)} call={call} workspaceId={workspace.id} workers={workers} canInstall={canEdit&&workspace.role==="admin"} admin={workspace.role==="admin"} busy={busy}
        offline={offline} onSend={now=>deliver(message,now)} onRemove={()=>{attempts.current.delete(message.key);drop(message.key);}}/>)}
      {job&&<ThreadTurn title="3D model" prompt="" references={<Thumb mini src={assetThumbUrl(workspace.id,job.picture.id,160)} label="Picture given"/>}>
        <ProblemCard tone={job.error?"failed":"working"} title={job.error?"The 3D model did not start":"Making the 3D model"}
          text={job.error?plainProblem(job.error).text:"The picture is being prepared. The model appears here."} details={job.error?plainProblem(job.error).details:undefined}
          action={job.error?{label:"Try again",onClick:()=>makeModel(job.picture,threadId)}:undefined}
          onDismiss={job.error?()=>setMaking(({[threadId!]:_gone,...rest})=>rest):undefined} dismissLabel="Remove"/>
      </ThreadTurn>}
      {project&&threadId&&<TeamRuns workspace={workspace} project={project} call={call} canEdit={canEdit} authorized={authorized} user={user} workers={workers}
        version={version+sent} titles={titles} thread={{id:threadId,arrange}} everyFailure/>}
    </ThreadView>
  </ThreadLayout>;
}

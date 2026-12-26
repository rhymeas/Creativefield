/** Canvas mode: the boards of each project (like files in folders), and one open as a Workbench.
 *  It takes the same props as the Simple chat (ModeScreen); the project list is its scope, as in Simple mode. */
import {useCallback,useEffect,useState} from "react";
import {Folder,LayoutGrid,Plus,SquarePen} from "lucide-react";
import {Button,EmptyState,IconButton,ItemList,ListItem,MediaCard,Meta,Notice,PanelSection,ProgressRing,SearchField,SectionHeader,ThreadLayout,WorkbenchPreview} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import type {Asset,Call,Project,User,Worker,Workspace} from "../api";
import type {IntentModels} from "../intent/plan";
import type {IntentTarget} from "../intent/router";
import {CanvasBoard} from "./CanvasBoard";
import {createBoard,listBoards,renameBoard,type BoardRecord} from "./boards-api";
import {assetUrl} from "../api";
import {pictureSrc} from "./viewport";
import "./canvas.css";

type Props={
  workspace:Workspace;call:Call;canEdit:boolean;authorized:boolean;user:User;version:number;
  projects:Project[];project?:Project;onProject:(id:string)=>void;onNewProject:()=>void;
  boardId?:string;catalogue:CapabilityManifestV2[];models:IntentModels;workers:Worker[];
  tools:Record<Exclude<IntentTarget,"unknown">,boolean>;onTool:(target:Exclude<IntentTarget,"unknown">,text:string,reference:Asset|null)=>void;
};

/** What a board link shows: the board, still listing, a failed list (Retry), or a clear end when the list has no such
 *  board (archived, deleted or another workspace's) instead of "Opening the board" forever. */
export function boardLinkState(listed:boolean,error:string,open?:BoardRecord,owner?:Project):"open"|"opening"|"failed"|"missing"{
  if(open&&owner)return "open";
  if(error)return "failed";
  return listed?"missing":"opening";
}

/** The list with a board just made on top, so its link opens it at once instead of "This board is not here"
 *  until the list is fetched again. */
export const withNewBoard=(list:BoardRecord[],made:BoardRecord)=>[made,...list.filter(item=>item.id!==made.id)];

export function CanvasWorkspace({workspace,call,canEdit,authorized,projects,project,onProject,onNewProject,boardId,catalogue,models,workers}:Props){
  const [boards,setBoards]=useState<BoardRecord[]>([]),[listed,setListed]=useState(false),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  /* Projects fold like Simple mode's: the current one opens; clicking the current one again folds it (user 2026-12-02). */
  const [unfolded,setUnfolded]=useState<Record<string,boolean>>({}),[q,setQ]=useState("");
  useEffect(()=>{if(project)setUnfolded(old=>project.id in old?old:{...old,[project.id]:true});},[project]);
  const load=useCallback(()=>listBoards(call,workspace.id).then(list=>{setBoards(list);setListed(true);}).catch(e=>setError((e as Error).message)),[call,workspace.id]);
  const open=boards.find(item=>item.id===boardId);
  useEffect(()=>{if(authorized&&(!boardId||!open))void load();},[load,authorized,boardId,!!open]);
  /* Opening a board of another project makes that project current. Projects without boards stay folded, except the current one. */
  useEffect(()=>{if(open&&open.project_id!==project?.id)onProject(open.project_id);},[open,project?.id,onProject]);

  /* Rename in place (rule 84): the list shows the new name at once and goes back if the server refuses. */
  async function rename(board:BoardRecord,title:string){
    const before=board.title;setBoards(list=>list.map(item=>item.id===board.id?{...item,title}:item));
    try{await renameBoard(call,workspace.id,board.id,title);}catch(e){setBoards(list=>list.map(item=>item.id===board.id?{...item,title:before}:item));setError((e as Error).message);}
  }
  async function newBoard(projectId:string){
    if(busy)return;setBusy(true);setError("");
    try{const count=boards.filter(item=>item.project_id===projectId).length;const made=await createBoard(call,workspace.id,projectId,`Board ${count+1}`);setBoards(list=>withNewBoard(list,made));location.hash=`canvas/${made.id}`;}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }

  if(boardId){
    const owner=projects.find(item=>item.id===open?.project_id);
    const link=boardLinkState(listed,error,open,owner);
    if(link!=="open"||!open||!owner)return <section className="cf-team__content cf-canvas">{link==="failed"?<EmptyState stage title="This board did not open" text={error} action={<Button variant="primary" onClick={()=>{setError("");void load();}}>Retry</Button>}/>
      :link==="missing"?<EmptyState stage title="This board is not here" text="It was archived or deleted, or it belongs to another workspace." action={<Button variant="primary" onClick={()=>{location.hash="canvas";}}>All boards</Button>}/>
      :<EmptyState stage plain title="Opening the board"/>}</section>;
    return <section className="cf-team__content cf-canvas">
      <CanvasBoard key={open.id} workspace={workspace} project={owner} call={call} canEdit={canEdit} boardId={open.id} title={open.title}
        catalogue={catalogue} ready={models.ready} workers={workers} onBack={()=>{location.hash="canvas";}} onRename={canEdit?title=>void rename(open,title):undefined}/>
    </section>;
  }

  const byProject=(id:string)=>boards.filter(board=>board.project_id===id);
  const text=q.trim().toLowerCase(),searching=!!text;
  const matching=(board:BoardRecord)=>!searching||board.title.toLowerCase().includes(text);
  const shown=searching?projects.filter(item=>byProject(item.id).some(matching)||item.name.toLowerCase().includes(text)):projects;
  const choose=(item:Project)=>{onProject(item.id);setUnfolded(old=>({...old,[item.id]:!(old[item.id]&&item.id===project?.id)}));};
  const mine=project?byProject(project.id):[];
  const edited=(board:BoardRecord)=>`Edited ${new Date(board.updated_at).toLocaleDateString(undefined,{day:"numeric",month:"short"})}`;

  /* The same two columns as Simple mode (ThreadLayout): projects fold on the left, the open project's boards are cards. */
  const sidebar=<>
    {canEdit&&project&&<ItemList compact label="Board"><ListItem icon={<SquarePen size={14}/>} title="New board" onClick={()=>void newBoard(project.id)}/></ItemList>}
    <SearchField label="Search boards" value={q} onChange={setQ} placeholder="Search boards"/>
    <PanelSection label="Projects" meta={canEdit?<IconButton label="New project" onClick={onNewProject}><Plus size={14}/></IconButton>:undefined}>
      <ItemList compact label="Projects">
        {shown.map(item=><ListItem key={item.id} icon={<Folder size={14}/>} title={item.name} selected={item.id===project?.id}
          status={byProject(item.id).some(board=>board.active)&&!unfolded[item.id]?<ProgressRing spin label="Working"/>:undefined}
          expanded={!!unfolded[item.id]||searching} onClick={()=>choose(item)} detailId={`cf-boards-${item.id}`}>
          <ItemList compact label={`Boards in ${item.name}`}>
            {byProject(item.id).filter(matching).map(board=><ListItem key={board.id} icon={<LayoutGrid size={14}/>} title={board.title}
              status={board.active?<ProgressRing spin label="Working"/>:undefined} onClick={()=>{location.hash=`canvas/${board.id}`;}} onRename={canEdit?title=>void rename(board,title):undefined}/>)}
          </ItemList>
        </ListItem>)}
      </ItemList>
    </PanelSection>
  </>;

  return <ThreadLayout sidebar={sidebar}><div className="cf-canvas-home">
    {error&&<Notice priority={40} title="Boards could not be loaded" actions={<Button variant="secondary" onClick={()=>{setError("");void load();}}>Retry</Button>}>{error}</Notice>}
    {!projects.length?<EmptyState stage title="Start with a project" text="Projects keep your boards and their results together." action={canEdit?<Button variant="primary" onClick={onNewProject}>New project</Button>:undefined}/>
      :!project?<EmptyState stage title="Choose a project" text="Its boards open here."/>
      :<>
        <SectionHeader large title={project.name} meta={<Meta>{mine.length===1?"1 board":`${mine.length} boards`}</Meta>}
          end={canEdit?<Button variant="primary" disabled={busy} onClick={()=>void newBoard(project.id)}>New board</Button>:undefined}/>
        {mine.length?<div className="ds-grid cf-canvas-home__boards">
          {mine.filter(matching).map(board=><MediaCard key={board.id} whole viewLabel={`Open ${board.title}`} onView={()=>{location.hash=`canvas/${board.id}`;}}
            media={<WorkbenchPreview label={`${board.title}: ${board.previews?.length?"its latest pictures":"no pictures yet"}`} srcs={(board.previews??[]).map(id=>pictureSrc(assetUrl(workspace.id,id),320))}/>}
            title={board.title} onRename={canEdit?title=>void rename(board,title):undefined} meta={<Meta>{board.active?"Working":edited(board)}</Meta>}/>)}
        </div>:<EmptyState stage title="No boards yet" text="A board holds pictures, blocks and their results side by side." action={canEdit?<Button variant="primary" onClick={()=>void newBoard(project.id)}>New board</Button>:undefined}/>}
      </>}
  </div></ThreadLayout>;
}

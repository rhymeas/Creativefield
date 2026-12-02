/** Canvas mode: the boards of each project (like files in folders), and one open as a Workbench.
 *  It takes the same props as the Simple chat (ModeScreen); the project list is its scope, as in Simple mode. */
import {useCallback,useEffect,useState} from "react";
import {Folder,LayoutGrid,Plus} from "lucide-react";
import {Button,EmptyState,IconButton,ItemList,ListItem,Notice,Page,PanelSection,ProblemBar,ProgressRing,SectionHeader} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import type {Asset,Call,Project,User,Worker,Workspace} from "../api";
import type {IntentModels} from "../intent/plan";
import type {IntentTarget} from "../intent/router";
import {CanvasBoard} from "./CanvasBoard";
import {createBoard,listBoards,type BoardRecord} from "./boards-api";
import "./canvas.css";

type Props={
  workspace:Workspace;call:Call;canEdit:boolean;authorized:boolean;user:User;version:number;
  projects:Project[];project?:Project;onProject:(id:string)=>void;onNewProject:()=>void;
  boardId?:string;catalogue:CapabilityManifestV2[];models:IntentModels;workers:Worker[];
  tools:Record<Exclude<IntentTarget,"unknown">,boolean>;onTool:(target:Exclude<IntentTarget,"unknown">,text:string,reference:Asset|null)=>void;
};

export function CanvasWorkspace({workspace,call,canEdit,authorized,projects,project,onProject,onNewProject,boardId,catalogue,models,workers}:Props){
  const [boards,setBoards]=useState<BoardRecord[]>([]),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const load=useCallback(()=>listBoards(call,workspace.id).then(setBoards).catch(e=>setError((e as Error).message)),[call,workspace.id]);
  useEffect(()=>{if(authorized)void load();},[load,authorized,boardId]);
  const open=boards.find(item=>item.id===boardId);
  /* Opening a board of another project makes that project current. Projects without boards stay folded, except the current one. */
  useEffect(()=>{if(open&&open.project_id!==project?.id)onProject(open.project_id);},[open,project?.id,onProject]);

  async function newBoard(projectId:string){
    if(busy)return;setBusy(true);setError("");
    try{const count=boards.filter(item=>item.project_id===projectId).length;const made=await createBoard(call,workspace.id,projectId,`Board ${count+1}`);location.hash=`canvas/${made.id}`;}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }

  if(boardId){
    const owner=projects.find(item=>item.id===open?.project_id);
    if(!open||!owner)return <section className="cf-team__content cf-canvas">{error?<EmptyState stage title="This board did not open" text={error} action={<Button variant="primary" onClick={()=>void load()}>Retry</Button>}/>:<EmptyState stage plain title="Opening the board"/>}</section>;
    return <section className="cf-team__content cf-canvas"><ProblemBar/>
      <CanvasBoard key={open.id} workspace={workspace} project={owner} call={call} canEdit={canEdit} boardId={open.id} title={open.title}
        catalogue={catalogue} ready={models.ready} workers={workers} onBack={()=>{location.hash="canvas";}}/>
    </section>;
  }

  return <section className="cf-team__content"><Page narrow>
    <SectionHeader large title="Canvas" end={canEdit&&project?<Button variant="primary" disabled={busy} onClick={()=>void newBoard(project.id)}>New board</Button>:undefined}/>
    <ProblemBar/>
    {error&&<Notice priority={40} title="Boards could not be loaded" actions={<Button variant="secondary" onClick={()=>{setError("");void load();}}>Retry</Button>}>{error}</Notice>}
    {!projects.length?<EmptyState stage title="Start with a project" text="Projects keep your boards and their results together." action={canEdit?<Button variant="primary" onClick={onNewProject}>New project</Button>:undefined}/>
      :<PanelSection label="Projects" meta={canEdit?<IconButton label="New project" onClick={onNewProject}><Plus size={14}/></IconButton>:undefined}>
        <ItemList label="Projects and their boards">
          {projects.map(item=>{const mine=boards.filter(board=>board.project_id===item.id);
            return <ListItem key={item.id} icon={<Folder size={14}/>} title={item.name} selected={item.id===project?.id} expanded={mine.length>0||item.id===project?.id} detailId={`cf-boards-${item.id}`} onClick={()=>onProject(item.id)}>
              <ItemList compact label={`Boards in ${item.name}`}>
                {mine.map(board=><ListItem key={board.id} icon={<LayoutGrid size={14}/>} title={board.title} status={board.active?<ProgressRing spin label="Working"/>:undefined} onClick={()=>{location.hash=`canvas/${board.id}`;}}/>)}
                {canEdit&&<ListItem icon={<Plus size={14}/>} title="New board" dim onClick={()=>void newBoard(item.id)}/>}
              </ItemList>
            </ListItem>;})}
        </ItemList>
      </PanelSection>}
  </Page></section>;
}

/** The phone's view through the phone door (server/phone-door.ts): the person's projects, library and runs, to look at.
 *  Nothing here writes. Over plain http there is no clipboard, microphone or offline install, so none is offered.
 *  States: loading · shown (empty or with files) · disconnected (removed, idle 30 days, turned off) · no answer. */
import {useCallback,useEffect,useState} from "react";
import {Button,DataRow,EmptyState,LazyVideo,MediaCard,MediaEditProvider,MediaViewer,Meta,MosaicGrid,MosaicTile,Page,Row,SectionHeader,SegmentedTabs,ShimmerText,StatusText} from "../../ds";
import {assetUrl,workspacePath} from "../api";

type Project={id:string;name:string};
type Item={id:string;name:string;media_type:string;content_type:string;created_at:string};
type ListedRun={id:string;title:string;state:string;created_at:string;output_ids:string[];output_content_type:string|null};
type Gone="disconnected"|"unreachable";
class PhoneError extends Error{constructor(readonly gone:Gone){super(gone);}}

async function read<T>(path:string):Promise<T>{
  const response=await fetch(`/api/v1${path}`,{credentials:"same-origin"}).catch(()=>{throw new PhoneError("unreachable");});
  if(!response.ok)throw new PhoneError(response.status===401?"disconnected":"unreachable");
  return response.json() as Promise<T>;
}
const VIEWS=[{id:"library",label:"Library"},{id:"runs",label:"Runs"}] as const;
const RUN_WORDS:Record<string,string>={succeeded:"Done",failed:"Failed",canceled:"Canceled",running:"Running",queued:"Waiting"};
const openable=(item:Item)=>item.media_type==="video"||item.media_type==="image"||item.media_type==="reference"||item.media_type==="mask"||item.media_type==="layer";

export default function PhoneViewer(){
  const [workspaceId,setWorkspace]=useState(""),[projects,setProjects]=useState<Project[]>([]),[projectId,setProject]=useState("");
  const [view,setView]=useState<(typeof VIEWS)[number]["id"]>("library"),[items,setItems]=useState<Item[]|null>(null),[cursor,setCursor]=useState<string|null>(null);
  const [runs,setRuns]=useState<ListedRun[]|null>(null),[shown,setShown]=useState<{src:string;name:string;video:boolean}|null>(null),[gone,setGone]=useState<Gone|null>(null),[round,setRound]=useState(0);
  const failed=useCallback((error:unknown)=>setGone(error instanceof PhoneError?error.gone:"unreachable"),[]);
  useEffect(()=>{
    let live=true;setGone(null);
    void read<{workspaceId:string}>("/phone/me").then(async me=>{
      const list=await read<Project[]>(workspacePath(me.workspaceId,"projects"));
      if(!live)return;setWorkspace(me.workspaceId);setProjects(list);setProject(old=>list.some(p=>p.id===old)?old:list[0]?.id??"");
    }).catch(e=>{if(live)failed(e);});
    return()=>{live=false;};
  },[round,failed]);
  const assets=useCallback((after?:string)=>read<{items:Item[];nextCursor:string|null}>(workspacePath(workspaceId,`assets?projectId=${projectId}${after?`&cursor=${encodeURIComponent(after)}`:""}`)),[workspaceId,projectId]);
  useEffect(()=>{
    if(!workspaceId||!projectId)return;
    let live=true;setItems(null);setRuns(null);setCursor(null);
    if(view==="library")void assets().then(page=>{if(live){setItems(page.items);setCursor(page.nextCursor);}}).catch(e=>{if(live)failed(e);});
    else void read<ListedRun[]>(workspacePath(workspaceId,`runs?projectId=${projectId}`)).then(list=>{if(live)setRuns(list);}).catch(e=>{if(live)failed(e);});
    return()=>{live=false;};
  },[workspaceId,projectId,view,round,assets,failed]);
  const more=()=>void assets(cursor!).then(page=>{setItems(old=>[...(old??[]),...page.items]);setCursor(page.nextCursor);}).catch(failed);

  if(gone)return <Page narrow><EmptyState stage plain
    title={gone==="disconnected"?"This phone is no longer connected":"Your computer did not answer"}
    text={gone==="disconnected"?"On your computer, open Settings, choose Connect a phone and scan the new code.":"Check that it is on, that Use on my phone is turned on and that both are on the same Wi-Fi."}
    action={<Button variant="secondary" onClick={()=>gone==="disconnected"?location.reload():setRound(n=>n+1)}>Try again</Button>}/></Page>;
  const loading=<ShimmerText as="p">Loading</ShimmerText>;
  return <MediaEditProvider lookOnly><Page>
    <SectionHeader large title="Your work"/>
    {projects.length>1&&<Row label="Project" value={projectId} display={projects.find(p=>p.id===projectId)?.name??""} onChange={setProject} options={projects.map(p=>({value:p.id,label:p.name}))}/>}
    <SegmentedTabs label="What to look at" value={view} items={[...VIEWS]} onChange={setView}/>
    {!workspaceId?loading:!projectId?<EmptyState plain title="No projects yet" text="Projects made on your computer appear here."/>:view==="library"?
      !items?loading:!items.length?<EmptyState plain title="Nothing here yet" text="Pictures and films from your computer appear here."/>:<>
        <MosaicGrid label="Your library">{items.map(item=>{
          const src=assetUrl(workspaceId,item.id),video=item.content_type.startsWith("video/");
          return <MosaicTile key={item.id}>{openable(item)
            ?<MediaCard quiet fill viewLabel={`Open ${item.name}`} onView={()=>setShown({src,name:item.name,video})} media={video?<LazyVideo src={src} poster={`${src}?w=640`} label={item.name} autoPlay={false}/>:<img src={`${src}?w=640`} alt={item.name} loading="lazy"/>}/>
            :item.content_type.startsWith("audio/")?<MediaCard title={item.name} media={<audio src={src} controls preload="none" aria-label={item.name}/>}/>
            :<DataRow title={item.name} meta={<Meta>Open this file on your computer.</Meta>}/>}</MosaicTile>;
        })}</MosaicGrid>
        {cursor&&<Button variant="secondary" onClick={more}>Show more</Button>}
      </>
    :!runs?loading:!runs.length?<EmptyState plain title="No runs yet" text="What you make on your computer appears here."/>
    :<div>{runs.map(run=>{
      const output=run.output_ids[0],video=!!run.output_content_type?.startsWith("video/"),visual=video||!!run.output_content_type?.startsWith("image/");
      return <DataRow key={run.id} title={run.title} meta={<Meta parts={[new Date(run.created_at).toLocaleString()]}/>}
        status={<StatusText tone={run.state==="succeeded"?"ok":run.state==="failed"?"warn":"active"}>{RUN_WORDS[run.state]??"Working"}</StatusText>}
        actions={output&&visual?<Button variant="secondary" onClick={()=>setShown({src:assetUrl(workspaceId,output),name:run.title,video})}>View</Button>:undefined}/>;
    })}</div>}
    <MediaViewer open={!!shown} src={shown?.src??""} name={shown?.name??""} mediaType={shown?.video?"video":"image"} onClose={()=>setShown(null)}/>
  </Page></MediaEditProvider>;
}

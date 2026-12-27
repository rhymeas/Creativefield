import { useEffect,useMemo,useState,type ReactNode } from "react";
import { RefreshCw,Sparkles } from "lucide-react";
import { ProblemCard } from "../ds/problem-card";
import { DensityControl,EmptyState,IconButton,Notice,Page,SearchField,SectionHeader,SegmentedTabs,Toolbar } from "../ds";
import { visibleCapabilities } from "../capabilities/catalogue";
import { CatalogueSections,type CatalogueInstall } from "./CatalogueSections";
import type { CapabilityManifestV2,ReadinessState,Requirement } from "../capabilities/types";
import { describeReadiness,type Readiness } from "../workflow/readiness";

export type CatalogueStatus={state:Readiness["state"]|ReadinessState;reasons?:string[];missing?:Requirement[];missingNodes?:string[];missingFiles?:Array<{folder:string;file:string}>;invalidValues?:Readiness["invalidValues"]};
export type CatalogueControls={view:"models"|"nodes"|"try";query:string;/** Empties the one search field, so an empty result can undo itself (rule 26). */onClearQuery?:()=>void};
const requirementLabel:Record<Requirement["kind"],string>={node:"Node",model:"Model",software:"Software",credential:"Credential"};
export const requirementKindLabel=(kind:Requirement["kind"])=>requirementLabel[kind];
export function statusReasons(status:CatalogueStatus|undefined):string[]{
  if(!status)return ["Requirements have not been checked."];
  if(status.reasons?.length)return status.reasons;
  const legacy=describeReadiness({state:status.state as Readiness["state"],missingNodes:status.missingNodes??[],missingFiles:status.missingFiles??[],invalidValues:status.invalidValues??[]});
  return legacy.length?legacy:status.state==="offline"?["Start or connect the selected ComfyUI worker, then recheck requirements."]:[];
}
export const CATALOGUE_WAIT_MS=20_000;
/* The list is the one the team server sends (GET /api/v1/workspaces/:id/catalogue), so the browser
   never adds a pack of its own. This only searches and filters what arrived. */
export function filterCatalogue(items:CapabilityManifestV2[],query:string,coverage="all") {
  const needle=query.trim().toLowerCase();
  return items.filter(m=>(coverage!=="supported"||m.coverage.local==="implemented")&&(!needle||`${m.title} ${m.description} ${m.tickets.join(" ")}`.toLowerCase().includes(needle)));
}
export function CapabilityCatalogue({manifests,statuses,checking,onRecheck,recheckLabel="Recheck requirements",onChoose,onLibrary,library,embedded=false,loadFailed,onReload,plain,install,setup}:{/** While no ComfyUI is connected: the setup box, shown instead of workflows that could not run. */setup?:ReactNode;/** Outside Developer Mode: no node names, file names or checksums. */plain?:boolean;install?:CatalogueInstall;manifests?:CapabilityManifestV2[];statuses:Record<string,CatalogueStatus>;checking:boolean;onRecheck:()=>void;recheckLabel?:string;onChoose:(id:string)=>void;onLibrary:()=>void;library?:ReactNode|((controls:CatalogueControls)=>ReactNode);embedded?:boolean;/** Why the list did not arrive. */loadFailed?:string;/** Reads the list again. */onReload?:()=>void}) {
  const [query,setQuery]=useState(""),[coverage,setCoverage]=useState("all");
  const [view,setView]=useState<"models"|"nodes"|"try"|"workflows">(library?"models":"workflows");
  const [libraryQuery,setLibraryQuery]=useState(""),[late,setLate]=useState(false);
  /* A list that neither arrives nor fails still ends in a reason and a way on. */
  const empty=!manifests?.length;
  useEffect(()=>{if(!empty){setLate(false);return;}const timer=setTimeout(()=>setLate(true),CATALOGUE_WAIT_MS);return()=>clearTimeout(timer);},[empty,late]);
  /* Without a library (the website has no models of its own) there is only this view. */
  const workflows=view==="workflows"||!library;
  const items=useMemo(()=>filterCatalogue(visibleCapabilities(manifests??[]),query,coverage),[manifests,query,coverage]);
  const available=items.filter(m=>m.coverage.local==="implemented"&&statuses[m.id]?.state==="ready");
  const unavailable=items.filter(m=>!available.includes(m));
  const needsSetup=!!setup&&!!manifests?.length&&!available.length;
  const search=workflows
    ? <SearchField label="Search capabilities" placeholder="Search workflows" value={query} onChange={setQuery}/>
    : <SearchField label={view==="nodes"?"Search installed nodes":view==="try"?"Search models to try":"Search installed models"} placeholder={view==="nodes"?"Search nodes":view==="try"?"Search models to try":"Search models or folders"} value={libraryQuery} onChange={setLibraryQuery}/>;
  const filters=<div className="cf-catalogue__filters">
    <SegmentedTabs quiet large label="Implementation status" value={coverage} onChange={setCoverage} items={[{id:"all",label:"All"},{id:"supported",label:"Supported"}]}/>
  </div>;
  const libraryNode=typeof library==="function"?library({view:view==="workflows"?"models":view,query:libraryQuery,onClearQuery:()=>setLibraryQuery("")}):library;
  const recheck=workflows&&<IconButton label={checking?"Checking ComfyUI":recheckLabel} disabled={checking} onClick={onRecheck}><RefreshCw size={14}/></IconButton>;
  const actions=<>{recheck}<DensityControl /></>;
  const modalActions=<>{recheck}{search}<DensityControl /></>;
  return <main className={`ds-catalogue${embedded?" ds-catalogue--modal":""}`} aria-label="Models"><Page>
    {!embedded&&<SectionHeader large title="Models" end={actions}/>}
    <Toolbar end={embedded?modalActions:undefined}>
      {library&&<SegmentedTabs quiet large label="Models view" value={view} onChange={setView} items={[{id:"models",label:"Models"},{id:"nodes",label:"Nodes"},{id:"try",label:"Try"},{id:"workflows",label:"Workflows"}]}/>}
      {workflows&&!needsSetup&&filters}
      {!embedded&&search}
    </Toolbar>
    {!workflows&&libraryNode}
    {workflows&&needsSetup&&setup}
    {workflows&&!needsSetup&&<>
      {empty&&(loadFailed||late
        ?<ProblemCard title="The workflow list did not load" text={loadFailed?"CreativeField is not answering right now.":"It is taking too long to arrive."} details={loadFailed} action={{label:"Try again",onClick:()=>{setLate(false);(onReload??onRecheck)();}}}/>
        :<EmptyState icon={<Sparkles size={18}/>} title="Loading workflows" text="Reading the workflow list."/>)}
      {!!manifests?.length&&!items.length&&<EmptyState icon={<Sparkles size={18}/>} title="No workflows match" text="Change the status or search text."/>}
      {!!unavailable.length&&!available.length&&<Notice tone="info" title="Setup required">Open a workflow to review its requirements and available model downloads.</Notice>}
      <CatalogueSections plain={plain} install={install} items={items} statuses={statuses} checking={checking} onChoose={onChoose} onLibrary={onLibrary}/>
    </>}
  </Page></main>;
}

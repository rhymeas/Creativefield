/** Why Modify cannot run here, and the one way out (rule 36), told apart and worded as on the Canvas (gap-fix.ts,
 *  tool-gap.ts): missing files install in place, a ComfyUI that does not answer is started or checked. */
import type {CapabilityManifestV2} from "../../capabilities/types";
import {ProblemCard} from "../../ds/problem-card";
import type {Call,Worker,Workspace} from "../../team/api";
import {ASK_ADMIN,gapFix} from "../../team/canvas/gap-fix";
import {useStartComfy} from "../../team/canvas/start-comfy";
import {plainProblem} from "../../team/problems";
import {showSetup} from "../../team/setup-running";
import {gapText} from "../../team/tool-gap";
import {useToolInstall} from "../../team/ToolInstall";

type Fix={label:string;onClick:()=>unknown;busy?:boolean};
type Props={call:Call;workspace:Workspace;canEdit:boolean;/** The editor's own way out: Models, or finishing the selection. */fix:Fix;/** Its title and sentence. */title:string;reason?:string;
  /** Set when no editor at all is ready: the tool the Canvas would install, and the ComfyUIs. */tool?:CapabilityManifestV2;workers?:readonly Worker[]};

export function ModifyNotReady({call,workspace,canEdit,fix,title,reason,tool,workers=[]}:Props){
  const starter=useStartComfy(call,workspace.id,workers as Worker[]);
  const install=useToolInstall({call,workspace,workers:starter.workers,canInstall:canEdit});
  const gap=tool&&canEdit?gapFix(tool,starter.workers,workspace.role==="admin"):null;
  const card=(()=>{
    if(!tool||!gap)return <ProblemCard tone="needs" title={title} text={`${reason} The editor stays available while setup is incomplete.`} action={canEdit?fix:undefined}/>;
    if("worker" in gap){
      if(gap.kind==="ask")return <ProblemCard tone="needs" text={ASK_ADMIN}/>;
      const busy=starter.starting===gap.worker.id,start=gap.kind==="start";
      return <ProblemCard tone={starter.said?"working":"needs"} text={starter.failed?plainProblem(starter.failed).text:starter.said||gapText(tool,"offline")}
        action={{label:start?(busy?"Starting…":"Start ComfyUI"):(busy?"Checking…":"Check again"),busy,onClick:()=>(start?starter.start:starter.check)(gap.worker.id)}}/>;
    }
    if(gap.kind==="setup")return <ProblemCard tone="working" text={gapText(tool,"offline")} action={{label:"See setup progress",onClick:showSetup}}/>;
    if(gap.kind==="restarting")return <ProblemCard tone="working" text={gapText(tool,"restarting")}/>;
    if(gap.kind==="connect")return <ProblemCard tone="needs" text={gapText(tool,"none")} action={fix}/>;
    const text=gapText(tool,"files"),said=install.message({text,install:tool});
    if(!said)return <ProblemCard tone="needs" text={text} action={fix}/>;
    return <ProblemCard tone={said.action?"needs":"working"} text={said.text} action={said.action}/>;
  })();
  return <>{card}{install.dialog}</>;
}

import {Button,Notice} from "../ds";
import {PermissionNotice,type ModelPermissionNeed} from "./ModelPermission";
import type {Call} from "./api";

/** The server's install job (server/model-install.ts). */
export type InstallJob={capabilityId:string;workerId:string;title:string;state:"installing"|"restart"|"restarting"|"done"|"failed"|"stopped";error?:string;
  items:{kind:"model"|"node";name:string;bytes:number;done:number;state:"queued"|"working"|"done"|"failed";error?:string}[];
  /** Bytes per second over the last 10 s, while known. */
  rate?:number;
  /** Tools the same setup downloads after this one. */
  after?:number;
  /** The files are there; smaller copies are being made for this computer. */
  preparing?:boolean;
  /** The model's maker asks for a free sign-in first (ModelPermission.tsx). */
  permission?:ModelPermissionNeed};

/** The install job when it needs the person: restarting, stopped or failed, each with its one way out. A running
    download is not a problem: it is a job in the Jobs menu (JobQueueIndicator, with Stop) and a line on the tool's
    Generate footer (install-words.ts). */
export function InstallNotice({inline,job,onRetry,onCheck,call,workspaceId}:{/** At the tool's Generate instead of the problem bar, which is closed in the Jobs menu. */inline?:boolean;job:InstallJob;call:Call;workspaceId:string;onStop?:()=>void;onRetry:()=>void;onCheck:()=>void}){
  if(job.state==="installing")return null;
  if(job.state==="restarting")return <Notice inline={inline} consequence priority={35} title="Restarting ComfyUI">The new nodes load when ComfyUI is back; this takes about a minute.</Notice>;
  if(job.state==="restart")return <Notice inline={inline} consequence priority={35} title="Restart ComfyUI to finish" actions={<Button variant="secondary" onClick={onCheck}>Check again</Button>}>{job.error??"Close the ComfyUI window and start it again so it loads the new nodes."}</Notice>;
  if(job.state==="stopped")return <Notice inline={inline} consequence priority={35} title="Install stopped" actions={<Button variant="secondary" onClick={onRetry}>Continue</Button>}>Downloaded parts are kept, so it continues where it stopped.</Notice>;
  if(job.permission)return <PermissionNotice inline={inline} need={job.permission} call={call} workspaceId={workspaceId} onSaved={onRetry}/>;
  return <Notice inline={inline} consequence priority={35} title="Install stopped" actions={<Button variant="secondary" onClick={onRetry}>Try again</Button>} details={job.items.filter(item=>item.error).map(item=>`${item.name}: ${item.error}`).join("\n")}>{job.error??"Something went wrong while installing."} Downloaded parts are kept.</Notice>;
}

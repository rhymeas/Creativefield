/* A problem's Details open as a message dialog (rule 36, user 2026-12-05 "look not designed and are way too wide"):
   as narrow as a confirmation, the problem's icon beside its title, the sentence at reading size and the problem's own
   ways out at the bottom. The problem bar's Notice opens it. */
import {useState,type ReactNode} from "react";
import {Button,CodeLine,Dialog} from "./components";
import "./problem-details.css";

export function ProblemDetails({title,details,icon,actions,children}:{title:string;details?:string;icon?:ReactNode;actions?:ReactNode;children?:ReactNode}) {
  const [open,setOpen]=useState(false);
  return <><Button variant="ghost" onClick={()=>setOpen(true)}>Details</Button><Dialog open={open} title={title} icon={icon} className="ds-dialog--message" onClose={()=>setOpen(false)} footer={actions}>{children && <p className="ds-dialog__text">{children}</p>}{details && <CodeLine copyLabel="Copy details">{details}</CodeLine>}</Dialog></>;
}

/** A problem row's ways out in one group: Details (when there is more to read) and the problem's own buttons. Beside
 *  the title in the problem bar, on their own line under it in the jobs dropdown (job-queue.css). */
export function ProblemWays({title,details,icon,actions,children}:{title?:string;details?:string;icon?:ReactNode;actions?:ReactNode;children?:ReactNode}) {
  const more=title?!!(children||details):!!details;
  if(!more&&!actions)return null;
  return <div className="ds-problemrow__ways">{more&&<ProblemDetails title={title??"Error details"} details={details} icon={title?icon:undefined} actions={title?actions:undefined}>{title?children:undefined}</ProblemDetails>}{actions&&<div className="ds-problemrow__actions">{actions}</div>}</div>;
}

/* The one look of a 3D model that cannot be shown: try it again, or take the file and open it elsewhere. */
import {LinkButton} from "../ds";
import {ProblemCard} from "../ds/problem-card";
import "./model-unavailable.css";

export function ModelUnavailable({url,details,onRetry}:{url:string;details?:string;onRetry:()=>void}){
  return <div className="cf-model-unavailable" onClick={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()} onPointerDown={event=>event.stopPropagation()}>
    <ProblemCard size="tile" title="The 3D view did not open" text="Try again, or download the file." details={details}
      action={{label:"Try again",onClick:onRetry}} actions={<LinkButton variant="ghost" href={url} download>Download</LinkButton>}/>
  </div>;
}

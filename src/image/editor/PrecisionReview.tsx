import {useState} from "react";
import {Block,Button,ClampText,CompareWipe,Dialog,DriftOverlay,InfoButton,LinkButton,MaskOverlay,Meta,Notice,ResultGrid,StatusText,Toolbar} from "../../ds";
import type {PreservationRecord} from "../../capabilities/edit-preservation";
import {assetUrl,workspacePath,type Run} from "../../team/api";
import {RunDevelop} from "../../team/RunDevelop";
import {ProblemCard} from "../../ds/problem-card";
import {failedProblem} from "./use-editor-problems";

export type PrecisionResult={runId:string;record:PreservationRecord};

export function PrecisionReview({open,onClose,workspaceId,run,result,onCancel,onKeep,onRetake,working,errorMessage}:{open:boolean;onClose:()=>void;workspaceId:string;run:Run|null;result:PrecisionResult|null;onCancel:()=>Promise<void>;onKeep?:()=>Promise<void>;onRetake?:()=>Promise<void>;working?:boolean;errorMessage?:string}){
  const [overlay,setOverlay]=useState<"mask"|"drift"|null>("mask");
  const [busy,setBusy]=useState(false),[failure,setFailure]=useState<ReturnType<typeof failedProblem>>(null),[attempt,setAttempt]=useState(0);
  const act=async(title:string,action:()=>Promise<void>)=>{setBusy(true);setFailure(null);try{await action();}catch(e){setFailure(failedProblem(title,e,{retry:()=>act(title,action)}));}finally{setBusy(false);}};
  /* A picture that did not load is asked for again with a fresh element. */
  const notShown=(title:string,text:string)=>setFailure({title,text,tone:"failed",place:"stage",action:{label:"Try again",run:()=>{setFailure(null);setAttempt(value=>value+1);}}});
  const p=result?.record,qa=p?.qa;
  const raw=errorMessage||(!p&&run?.state==="failed"?(run.error??"The edit ended without a result."):"");
  /* The footer has Retake for a run that failed, so that card carries no second button. */
  const problem=failure??(raw?failedProblem("The precision edit did not finish",raw):null);
  const cancellable=run&&["pending","submitting","submission_unknown","queued","running"].includes(run.state);
  return <Dialog wide open={open} title="Precision edit review" onClose={onClose} footer={<Toolbar>
    {cancellable&&<Button variant="secondary" disabled={busy} onClick={()=>void act("The run was not stopped",onCancel)}>Cancel</Button>}
    {onRetake&&!working&&run&&["succeeded","failed","canceled"].includes(run.state)&&<Button data-once variant="secondary" disabled={busy} onClick={()=>void onRetake()}>Retake</Button>}
    {p&&onKeep&&<Button variant="primary" disabled={busy} onClick={()=>void act("The result was not kept",onKeep)}>Keep candidate</Button>}
    <Button variant="secondary" onClick={onClose}>Close</Button>
  </Toolbar>}>
    <Block>
      {problem&&<ProblemCard title={problem.title} text={problem.text} details={problem.details} action={problem.action&&{label:problem.action.label,onClick:problem.action.run}}/>}
      {p&&qa?<>
        <Toolbar>
          <Button variant="secondary" aria-pressed={overlay==="mask"} onClick={()=>{setFailure(null);setOverlay(old=>old==="mask"?null:"mask");}}>Show mask</Button>
          <Button variant="secondary" aria-pressed={overlay==="drift"} onClick={()=>{setFailure(null);setOverlay(old=>old==="drift"?null:"drift");}}>Show drift</Button>
          <LinkButton variant="secondary" href={assetUrl(workspaceId,p.finalAssetId,true)}>Download PNG</LinkButton>
          <LinkButton variant="secondary" href={`/api/v1${workspacePath(workspaceId,`runs/${result.runId}/provenance`)}`} download={`precision-${result.runId}.json`}>Provenance JSON</LinkButton>
          <InfoButton title="Preservation details"><ClampText text={p.report}/><Meta>Drift: sRGB8 RGB channels; delta &gt; 2/255; effective-mask pixels &gt; 0/255 excluded. Tolerance: 0.1 % of protected pixels. Alpha is not measured.</Meta></InfoButton>
        </Toolbar>
        {qa.withinTolerance?<StatusText tone="ok">Protected · {qa.driftPercent!.toFixed(3)} % drift</StatusText>
          :!problem&&<Notice inline title={qa.protectedPixels?"Edit leaked outside the mask":"Mask leaves no protected region"} priority={80}>
            {qa.protectedPixels?`${qa.driftPercent!.toFixed(3)} % of protected pixels exceed the declared channel tolerance. Review the drift overlay before keeping this result.`:"This mask does not allow a protected-region measurement. The result is retained for review."}
          </Notice>}
        <CompareWipe key={attempt} before={assetUrl(workspaceId,p.sourceAssetId)} after={assetUrl(workspaceId,p.finalAssetId)}
          overlay={overlay==="mask"?<MaskOverlay src={assetUrl(workspaceId,p.effectiveMaskAssetId)} onError={()=>notShown("The mask was not shown","The mask picture did not load.")}/>
            :overlay==="drift"?<DriftOverlay src={`/api/v1${workspacePath(workspaceId,`runs/${result.runId}/preservation/drift`)}`} onError={()=>notShown("The drift view was not shown","The picture did not load. The measured drift is still in the provenance file.")}/>:undefined}/>
      </>:run?<ResultGrid count={1} aspect={1} label="Precision run"><RunDevelop workspaceId={workspaceId} run={run}/></ResultGrid>:<StatusText tone="idle">Preparing aligned inputs</StatusText>}
    </Block>
  </Dialog>;
}

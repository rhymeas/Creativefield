/* Showcase: the Jobs dropdown with a problem in it (rule 36). The problem row shows the icon beside its title and
   Details on the line below. Left: running jobs, and a problem with its own Dismiss, so there is no second one.
   Right: no jobs and a problem without buttons; the panel's Dismiss is the ✕ in the block's corner (user 2026-12-11). */
import {Button, Notice} from "./components";
import {JobQueueMenu} from "./JobQueueMenu";
import {ProblemHost} from "./problem-bar";

export function JobsWithProblem() {
  return <div style={{display: "flex", gap: 16, flexWrap: "wrap"}}>
    <ProblemHost>
      <JobQueueMenu items={[{id:"install",title:"MOSS-Image",status:"File 2 of 3 · 6.0 of 12.0 GB · about 2 min left",progress:.5,selectable:false,cancellable:true},{id:"shot",title:"TRELLIS.2 · Take 5",status:"Running · 1 min",progress:.75,cancellable:true},{id:"edit",title:"TRELLIS.2 · Take 6",status:"Queued · 1 min",cancellable:true}]} onCancel={async()=>{}} onRefresh={()=>{}} onSelect={()=>{}} onAll={()=>{}}/>
      <Notice priority={40} title="The canvas could not do that" actions={<Button variant="secondary">Dismiss</Button>}>That board is archived. Open another board or restore it first.</Notice>
    </ProblemHost>
    <ProblemHost>
      <JobQueueMenu items={[]} onRefresh={()=>{}} onSelect={()=>{}} onAll={()=>{}}/>
      <Notice priority={40} title="Restart Windows to free memory for renders">Windows is holding memory that renders need. A restart frees it.</Notice>
    </ProblemHost>
  </div>;
}

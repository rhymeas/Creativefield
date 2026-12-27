/* Showcase, "Problems": the one family (rule 36) in every size and tone, the field note, the upload tile and the
   app-wide card under the Jobs button (ProblemHost `contained` keeps it in flow here). */
import {Button, Notice, FieldNote} from "./components";
import {JobQueueMenu} from "./JobQueueMenu";
import {ProblemBar, ProblemHost} from "./problem-bar";
import {ProblemCard} from "./problem-card";
import {SetupProgress} from "./setup-progress";
import {ErrorBoundary} from "./error-boundary";

const wait = () => new Promise<void>(done => setTimeout(done, 900));
const failing = async () => { await wait(); throw new Error("connect ECONNREFUSED 127.0.0.1:8188"); };
const row = {display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-start"} as const;
const cell = {width: 360, maxWidth: "100%"} as const;
function Broken(): never { throw new Error("TypeError: Cannot read properties of undefined (reading 'frames')"); }

export function ProblemFamily() {
  const picture = "/examples/picture.webp";
  return <div style={{display: "flex", flexDirection: "column", gap: 24}}>
    <div style={cell}><SetupProgress label="Setting up" value={46} detail="6 min so far · about 7 min left" steps={[
      {id: "engine", label: "Setting up the AI engine", state: "done"},
      {id: "packages", label: "Preparing your graphics card", state: "active", value: 48, detail: "Downloading the parts that use your graphics card · 1.4 of 2.9 GB"},
      {id: "check", label: "Checking everything starts cleanly", state: "pending"}]}/></div>
    <div style={row}>
      <ProblemCard size="page" tone="needs" title="Set up CreativeField" text="Set up CreativeField once, then it makes pictures and videos on this computer." action={{label: "Set up CreativeField", onClick: wait, brand: true}}/>
      <div style={cell}><ErrorBoundary><Broken/></ErrorBoundary></div>
    </div>
    <div style={row}>
      <div style={cell}><ProblemCard title="The video was not made" text="The graphics memory ran full. Choose a shorter clip or a smaller size." action={{label: "Try again", onClick: wait}} details={"CUDA out of memory. Tried to allocate 2.00 GiB"}/></div>
      <div style={cell}><ProblemCard tone="needs" title="This tool needs more files" text="CreativeField can install them into your ComfyUI." action={{label: "Install · 21 GB", onClick: failing, brand: true}}/></div>
      <div style={cell}><ProblemCard tone="working" title="ComfyUI is starting" text="This model runs as soon as ComfyUI answers."/></div>
      <div style={cell}><Notice here title="Your picture could not be saved" actions={<Button variant="secondary">Try again</Button>}>Your work is still on screen.</Notice></div>
      <div style={cell}><Notice here tone="info">This model needs a picture of one person.</Notice></div>
      <div style={cell}><FieldNote>The address must start with http.</FieldNote></div>
    </div>
    <div style={{...row, alignItems: "stretch"}}>
      <div style={{width: 160, maxWidth: "100%"}}><ProblemCard size="tile" title="Not made" text="The graphics memory ran full." action={{label: "Try again", onClick: wait}} details="CUDA out of memory" onDismiss={() => {}} dismissLabel="Remove" picture={picture}/></div>
      <div style={{width: 240, maxWidth: "100%"}}><ProblemCard size="tile" tone="needs" title="Missing a model" text="Install it, then run this again." action={{label: "Install", onClick: wait}} picture={picture}/></div>
      <div style={{width: 320, maxWidth: "100%"}}><ProblemCard size="tile" tone="working" title="ComfyUI is restarting" text="Your run continues by itself." picture={picture}/></div>
    </div>
    <div style={row}>
      {[true, false].map(withJobs => <div key={String(withJobs)} style={{...cell, display: "flex", flexDirection: "column", alignItems: "flex-end"}}>
        <ProblemHost contained>
          {withJobs ? <JobQueueMenu items={[{id: "shot", title: "Wan 2.2 · Take 5", status: "Running · 1 min", progress: .75, cancellable: true}]} onCancel={async () => {}} onRefresh={() => {}} onSelect={() => {}} onAll={() => {}}/> : <ProblemBar/>}
          <Notice priority={60} title="The connection to CreativeField was lost" actions={<Button variant="secondary">Try again</Button>}>Your draft is kept.</Notice>
          {withJobs && <Notice priority={20} title="Restart Windows to free memory">Windows is holding memory that renders need.</Notice>}
        </ProblemHost>
      </div>)}
    </div>
  </div>;
}

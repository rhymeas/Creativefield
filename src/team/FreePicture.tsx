/* A picture on the operator's shared graphics card, for a signed-in visitor without a Comfy key (server/shared-gpu.ts). */
import {useRef, useState} from "react";
import {GenerateButton, Meta, ModelCard, Notice, Page, Panel, PromptField, Row, Split, Block} from "../ds";
import {ToolHero} from "./heroes";
import {workspacePath, ApiError, type Call, type Project, type Run, type User, type Workspace} from "./api";
import {RunHere, type FreeRenders} from "./RunHere";
import {TeamRuns} from "./TeamLibrary";

export const FREE_PICTURE = "z-image-turbo-t2i";
const SHAPES: Record<string, [number, number]> = {Square: [1024, 1024], Wide: [1344, 768], Tall: [768, 1344]};

export function FreePicture({free, workerId, workspace, project, user, call, version, canEdit, onQueued, onComfyKey}: {free: FreeRenders; workerId: string; workspace: Workspace; project: Project; user: User; call: Call; version: number; canEdit: boolean; onQueued: () => void; onComfyKey: () => void}) {
  const [prompt, setPrompt] = useState(""), [shape, setShape] = useState("Square"), [busy, setBusy] = useState(false), [error, setError] = useState(""), [left, setLeft] = useState(free.left ?? 0);
  /* Kept until the server answered, so a second click after a lost answer is the same picture and not another one. */
  const waiting = useRef<{about: string; key: string; seed: number}>();
  async function make() {
    const about = `${shape}/${prompt}`, [width, height] = SHAPES[shape];
    if (waiting.current?.about !== about) waiting.current = {about, key: crypto.randomUUID(), seed: Math.floor(Math.random() * 2 ** 32)};
    setBusy(true); setError("");
    try {
      await call<Run>(workspacePath(workspace.id, "runs"), "POST", {projectId: project.id, idempotencyKey: waiting.current.key, capabilityId: FREE_PICTURE, version: "0.1.0", routeId: "local", workerId, inputs: {}, controls: {prompt, width, height, batch_size: 1, steps: 8, seed: waiting.current.seed}, audioPolicy: "mute"});
      waiting.current = undefined; setLeft(now => Math.max(0, now - 1)); onQueued();
    } catch (problem) {
      if (problem instanceof ApiError && problem.status < 500) waiting.current = undefined;
      if (problem instanceof ApiError && problem.status === 429) setLeft(0);
      setError((problem as Error).message);
    } finally { setBusy(false); }
  }
  return <Page><Split>
    <Panel footer={<GenerateButton busy={busy} label="Generate" disabled={!left || !prompt.trim() || !canEdit} onClick={() => void make()} />}>
      <div className="cf-form">
        <ModelCard title="Create image" subtitle="Z-Image Turbo · free" />
        <Meta>{left ? `${left} of ${free.perDay} free pictures left today. The first one can take a few minutes while the graphics card wakes up.` : "No free pictures left today. They come back at midnight UTC."}</Meta>
        {error && <Notice inline title="The picture was not started">{error}</Notice>}
        <PromptField label="Prompt" placeholder="Describe the result you want" value={prompt} disabled={busy || !canEdit} onChange={setPrompt} />
        <Row label="Shape" display={shape} value={shape} disabled={busy} options={Object.keys(SHAPES).map(value => ({value, label: value}))} onChange={setShape} />
        {!left && <RunHere onComfyKey={onComfyKey} />}
      </div>
    </Panel>
    <Block><ToolHero kind="picture" usable={left > 0} /><TeamRuns workspace={workspace} project={project} user={user} call={call} canEdit={canEdit} authorized version={version} titles={{[FREE_PICTURE]: "Z-Image Turbo"}} capabilityId={[FREE_PICTURE]} /></Block>
  </Split></Page>;
}

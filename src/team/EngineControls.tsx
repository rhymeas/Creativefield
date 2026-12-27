// Developer Mode only (navigation.settings.engineControls): update the engine, or go back to the previous one.
// The words and the buttons come from engine-controls.ts; the server does the work (server/engine/routes.ts).
import {useCallback, useEffect, useState} from "react";
import {Block, Button, Meta, Notice, StatusText, Toolbar} from "../ds";
import {workspacePath, type Call} from "./api";
import {engineControlsView, type EngineStatus} from "./engine-controls";

export function EngineControls({call, workspaceId}: {call: Call; workspaceId: string}) {
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const read = useCallback(() => call<EngineStatus>(workspacePath(workspaceId, "engine"), "GET").then(setStatus).catch(() => undefined), [call, workspaceId]);
  useEffect(() => { void read(); }, [read]);
  const view = engineControlsView(status);
  const busy = sending || !!view.working;
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void read(), 3000);
    return () => clearInterval(timer);
  }, [busy, read]);
  async function act(path: string, body?: object) {
    setSending(true); setError("");
    try { await call(workspacePath(workspaceId, path), "POST", body); await read(); }
    catch (cause) { setError((cause as Error).message); }
    finally { setSending(false); }
  }
  const update = () => void act("engine/install", {update: true}), back = () => void act("engine/rollback");
  if (view.hidden && !error) return null;
  const problem = error ? {title: "That did not work", text: error, details: undefined, retry: "update" as const} : view.problem;
  return <Block label="Engine">
    <Meta parts={view.meta}/>
    <Toolbar>
      {view.updateLabel && <Button variant="secondary" disabled={busy} onClick={update}>{view.updateLabel}</Button>}
      {view.backLabel && <Button variant="secondary" disabled={busy} onClick={back}>{view.backLabel}</Button>}
      {view.working && <StatusText tone="active">{view.working}</StatusText>}
    </Toolbar>
    {problem && !view.working && <Notice priority={50} title={problem.title} details={problem.details}
      actions={problem.retry && <Button data-once variant="secondary" disabled={busy} onClick={problem.retry === "back" ? back : update}>Try again</Button>}>{problem.text}</Notice>}
  </Block>;
}

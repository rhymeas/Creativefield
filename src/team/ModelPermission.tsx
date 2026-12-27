// A model whose publisher asks for a free sign-in at Hugging Face (server/hf-access.ts): one dialog with the two
// things to do, the model's page and the access key. The key goes to this computer's server once, is checked there
// and saved; then the download goes on by itself.
import {useState} from "react";
import {Button, Dialog, LinkButton, Meta, Notice, TextField} from "../ds";
import {workspacePath, type Call} from "./api";

const KEYS_URL = "https://huggingface.co/settings/tokens";

import type {ModelPermissionNeed} from "./install-job";
export type {ModelPermissionNeed};

export function ModelPermission({need, call, workspaceId, onClose, onSaved}: {need: ModelPermissionNeed; call: Call; workspaceId: string; onClose: () => void; onSaved: () => void}) {
  const [key, setKey] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const submit = async () => {
    const token = key.trim();
    if (busy) return;
    if (!token) { setError("Paste the access key first."); return; }
    setBusy(true); setError("");
    try { await call(workspacePath(workspaceId, "install/permission"), "POST", {token}); onSaved(); }
    catch (cause) { setError((cause as Error).message); setBusy(false); }
  };
  return <Dialog open title="Get this model's permission" onClose={onClose}
    footer={<><Button variant="ghost" onClick={onClose}>Not now</Button><Button variant="primary" disabled={busy} onClick={() => void submit()}>{busy ? "Checking…" : "Save and download"}</Button></>}>
    <Meta>{need.model} is free, but its maker asks you to sign in at Hugging Face and accept the terms once.</Meta>
    <LinkButton variant="secondary" href={need.page} target="_blank" rel="noreferrer">1. Open the model's page and accept</LinkButton>
    <LinkButton variant="secondary" href={KEYS_URL} target="_blank" rel="noreferrer">2. Create an access key (type: Read)</LinkButton>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <TextField label="3. Paste the access key" type="password" autoComplete="off" value={key} onChange={setKey} error={error || undefined}
        hint="It stays on this computer and is only sent to Hugging Face."/>
    </form>
  </Dialog>;
}

/** The stopped download with this one way on: its notice, and the dialog behind the button. */
export function PermissionNotice({inline, need, call, workspaceId, onSaved}: {inline?: boolean; need: ModelPermissionNeed; call: Call; workspaceId: string; onSaved: () => void}) {
  const [open, setOpen] = useState(false);
  return <>
    <Notice inline={inline} consequence priority={35} title="This model needs your free Hugging Face permission" actions={<Button variant="secondary" onClick={() => setOpen(true)}>Get permission</Button>}>It takes about two minutes, once. Then the download continues.</Notice>
    {open && <ModelPermission need={need} call={call} workspaceId={workspaceId} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); onSaved(); }}/>}
  </>;
}

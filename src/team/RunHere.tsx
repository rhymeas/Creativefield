/* The one choice a visitor of the website gets wherever a tool needs a graphics card (,): connect the
   own PC (the app, for now) or a Comfy account, plus the operator's shared card for pictures when one is set up. Every
   such place shows this, never an error and never a dead button. When to show it: `connection` in navigation.ts. */
import {useEffect, useState} from "react";
import {Sparkles} from "lucide-react";
import {Button, Dialog, EmptyState, ItemList, ListItem, Meta, Toolbar, useCopy, usePhone} from "../ds";
import {AccountDialog} from "./AccountDialog";
import type {Call} from "./api";
import type {Connection} from "./navigation";
import {countEvent} from "./telemetry";

export const GET_APP_HREF = "#home/download";
/** What `GET auth/free-renders` answers. */
export type FreeRenders = {offered: boolean; signedIn?: boolean; perDay?: number; left?: number; workers?: {id: string; workspaceId: string}[]};

/** Tools that exist only in the app: a Comfy key would not open them here, so it is not offered. */
const APP_ONLY: [RegExp, string][] = [
  [/^#video\/transform\/reframe/, "Reframe"], [/^#video\/enhance/, "Enhance"], [/^#video\/effects/, "Effect clips"],
  [/^#remix/, "Remix Studio"], [/^#marketing/, "Ad Studio"], [/^#block\/film/, "Film Studio"],
  [/^#3d\/image/, "Picture to 3D"], [/^#3d\/text/, "Text to 3D"], [/^#3d\/tools/, "The 3D tools"], [/^#3d\/workflows/, "The 3D workflows"], [/^#workflow\//, "This workflow"],
];
export const appOnlyTool = (hash: string): string | undefined => APP_ONLY.find(([address]) => address.test(hash))?.[1];

export function useFreeRenders(call: Call, wanted: boolean): FreeRenders | undefined {
  const [free, setFree] = useState<FreeRenders>();
  useEffect(() => { if (!wanted) return; let active = true; void call<FreeRenders>("/auth/free-renders").then(answer => { if (active) setFree(answer); }).catch(() => {}); return () => { active = false; }; }, [call, wanted]);
  return free;
}

const getApp = () => { countEvent("run_choice", "get_app"); location.hash = GET_APP_HREF; };
/** Connecting the own PC means the app for now: download it on a computer; a phone sends or copies the link to it. */
function ConnectPc({onClose}: {onClose: () => void}) {
  const phone = usePhone(), [copied, copy] = useCopy();
  const link = () => new URL(GET_APP_HREF, location.href).href;
  const share = () => { countEvent("run_choice", "get_app"); void navigator.share({title: "CreativeField", url: link()}).catch((error: Error) => { if (error.name !== "AbortError") copy(link()); }); };
  const canShare = typeof navigator !== "undefined" && !!navigator.share;
  return <Dialog open title="Connect my PC" onClose={onClose} footer={phone ? <>
    {canShare && <Button variant="secondary" onClick={share}>Send the link</Button>}
    <Button variant="primary" onClick={() => { countEvent("run_choice", "get_app"); copy(link()); }}>{copied === "done" ? "Link copied" : copied === "failed" ? "Copy did not work" : "Copy the link"}</Button>
  </> : <Button variant="primary" onClick={() => { onClose(); getApp(); }}>Download the app</Button>}>
    <p>{phone ? "The app is installed on your PC, not on this phone." : "The free app runs every tool on your own PC. It needs a recent NVIDIA graphics card."}</p>
  </Dialog>;
}

export function RunHere({onComfyKey = () => {}, free, connection = "pc-or-comfy", note}: {onComfyKey?: () => void; free?: FreeRenders; connection?: Connection;
  /** The line under the buttons; "" where the screen already says it. */ note?: string}) {
  const [account, setAccount] = useState(false), [pc, setPc] = useState(false);
  useEffect(() => { if (connection !== "checking") countEvent("run_choice", "shown"); }, [connection]);
  if (connection === "checking") return null;
  const line = note ?? (connection === "pc" ? "Making the film needs the app on your PC." : "To make it, connect your PC or a Comfy account.");
  return <div className="cf-form cf-runhere">
    {free?.offered && <ItemList label="Free pictures">
      <ListItem icon={<Sparkles size={16} />} title={free.signedIn ? "Make pictures here for free" : "Sign in and make pictures here for free"}
        text={`Up to ${free.perDay} pictures a day on our graphics card. Pictures only, no video.`}
        onClick={() => { countEvent("run_choice", "shared"); if (free.signedIn) location.hash = "#image"; else setAccount(true); }} />
    </ItemList>}
    <Toolbar>
      <Button variant="primary" onClick={() => setPc(true)}>Connect my PC</Button>
      {connection === "pc-or-comfy" && <Button variant="surface" onClick={() => { countEvent("run_choice", "comfy_key"); onComfyKey(); }}>Connect Comfy</Button>}
    </Toolbar>
    {line && <Meta>{line}</Meta>}
    {pc && <ConnectPc onClose={() => setPc(false)} />}
    {account && <AccountDialog onClose={() => setAccount(false)} onSignedIn={async () => location.reload()} onComfyKey={onComfyKey} />}
  </div>;
}

/** A whole screen for a tool that only the app has. */
export function AppOnly({tool}: {tool: string}) {
  useEffect(() => countEvent("run_choice", "shown"), []);
  return <EmptyState stage title={`${tool} ${/tools|workflows$/.test(tool) ? "are" : "is"} in the app`} text="This part needs your own graphics card, so it is not on the website. The app is free and has every tool."
    action={<Button variant="primary" onClick={getApp}>Get the free app</Button>} />;
}

/* The one choice a visitor of the website gets wherever a tool needs a graphics card. The site has none of its
   own, so a tool either runs on the visitor's Comfy account, on the operator's shared card (pictures only, when one is
   set up) or in the app on their own computer. Every such place shows this, never an error and never a dead end. */
import {useEffect, useState} from "react";
import {Cloud, Download, Sparkles} from "lucide-react";
import {Button, EmptyState, ItemList, ListItem} from "../ds";
import {AccountDialog} from "./AccountDialog";
import type {Call} from "./api";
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
function GetApp() {
  return <ListItem icon={<Download size={16} />} title="Get the free app" text="Every tool runs on your own computer, without a key. You need a recent NVIDIA graphics card."
    onClick={getApp} />;
}

export function RunHere({onComfyKey, free}: {onComfyKey: () => void; free?: FreeRenders}) {
  const [account, setAccount] = useState(false);
  useEffect(() => countEvent("run_choice", "shown"), []);
  return <>
    <ItemList label="Choose how to render">
      {free?.offered && <ListItem icon={<Sparkles size={16} />} title={free.signedIn ? "Make pictures here for free" : "Sign in and make pictures here for free"}
        text={`Up to ${free.perDay} pictures a day on our graphics card. Pictures only, no video.`}
        onClick={() => { countEvent("run_choice", "shared"); if (free.signedIn) location.hash = "#image"; else setAccount(true); }} />}
      <ListItem icon={<Cloud size={16} />} title="Use my Comfy key" text="Render right here in the browser. Comfy does the work and uses the credits of your Comfy account."
        onClick={() => { countEvent("run_choice", "comfy_key"); onComfyKey(); }} />
      <GetApp />
    </ItemList>
    {account && <AccountDialog onClose={() => setAccount(false)} onSignedIn={async () => location.reload()} onComfyKey={onComfyKey} />}
  </>;
}

/** A whole screen for a tool that only the app has. */
export function AppOnly({tool}: {tool: string}) {
  useEffect(() => countEvent("run_choice", "shown"), []);
  return <EmptyState stage title={`${tool} ${/tools|workflows$/.test(tool) ? "are" : "is"} in the app`} text="This part needs your own graphics card, so it is not on the website. The app is free and has every tool."
    action={<Button variant="primary" onClick={getApp}>Get the free app</Button>} />;
}

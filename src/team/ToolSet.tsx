// "Get everything the main tools need" for a ComfyUI that is already connected (server/engine/tool-routes.ts): the same
// choice as the first setup (StarterChoice.tsx), then one queue on the server that goes on without this window.
//   checking -> choosing | nothing (all there: closes by itself when `quiet`, else says so) | failed (its reason)
//   choosing -> started (closes; the Jobs menu and the tool show the download) | failed
import {useEffect, useRef, useState} from "react";
import {Button, Dialog, Meta, Notice, StatusText, useToast} from "../ds";
import {workspacePath, type Call} from "./api";
import {plainProblem} from "./problems";
import {engineBusy, type FirstSetup, type Starter} from "./engine-install";
import {StarterChoice, starterChoice} from "./StarterChoice";
import {watchSetup} from "./setup-running";

type Offers = Starter & {outdated: boolean; setup?: FirstSetup};
const running = (setup?: FirstSetup) => setup?.step === "downloading" || engineBusy({state: "ready", available: true, setup});

export function ToolSetDialog({call, workspaceId, workerId, quiet = false, onClose}: {call: Call; workspaceId: string; workerId: string; /** Right after connecting: shows only when there is something to choose. */ quiet?: boolean; onClose: () => void}) {
  const [offers, setOffers] = useState<Offers>(), [picked, setPicked] = useState<string>(), [drive, setDrive] = useState<string>();
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [readFailed, setReadFailed] = useState(""), [round, setRound] = useState(0);
  const toast = useToast(), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    let live = true;
    setReadFailed("");
    call<Offers>(workspacePath(workspaceId, `engine/tools?workerId=${encodeURIComponent(workerId)}`), "GET").then(next => {
      if (!live) return;
      if (quiet && (!next.offers.length || running(next.setup))) close.current(); else setOffers(next);
    }, cause => { if (!live) return; if (quiet) close.current(); else setReadFailed((cause as Error).message); });
    return () => { live = false; };
  }, [workspaceId, workerId, quiet, round]);
  if (quiet && !offers) return null;
  const waiting = running(offers?.setup), choosing = !!offers?.offers.length && !waiting;
  const choice = choosing ? starterChoice(offers!, picked, drive) : undefined;
  /* No pack fits a drive: the sentence says so (StarterChoice.tsx), and there is nothing to start. */
  const startable = !!choice?.offers.length;
  const start = async () => {
    setBusy(true); setError("");
    try {
      const {packs, drive: where, own} = choice!.choice;
      /* Their drive is too full: CreativeField sets up its own engine and reads their models. */
      if (own) { await call(workspacePath(workspaceId, "engine/install"), "POST", {packs, drive: where, reuse: workerId}); watchSetup(call, workspaceId); }
      else await call(workspacePath(workspaceId, "engine/tools"), "POST", {workerId, packs, ...(where ? {drive: where} : {})});
      toast("Downloading. You can keep working; the Jobs menu shows how far it is.");
      onClose();
    } catch (cause) { setError((cause as Error).message); setBusy(false); }
  };
  return <Dialog open title="Get the main tools ready" onClose={onClose} footer={startable
    ? <><Button variant="ghost" onClick={onClose}>Not now</Button><Button variant="primary" disabled={busy || !choice?.room} onClick={() => void start()}>{busy ? "Starting…" : "Download"}</Button></>
    : <Button variant="secondary" onClick={onClose}>Close</Button>}>
    {!offers && !readFailed && <StatusText tone="active">Checking what is missing…</StatusText>}
    {waiting && <StatusText tone="active">Already downloading. The Jobs menu shows how far it is.</StatusText>}
    {choosing && <>
      <StarterChoice starter={offers!} picked={picked} onPick={setPicked} drive={drive} onDrive={setDrive} later={false}/>
      {startable && <Meta>The download continues when you close and open CreativeField again.</Meta>}
    </>}
    {offers && !offers.offers.length && !waiting && !offers.outdated && <StatusText tone="ok">Everything the main tools need is on this computer.</StatusText>}
    {offers?.outdated && <Notice inline tone="info" priority={8} title="Your ComfyUI is too old for some tools">Update ComfyUI, then open this again to add them.</Notice>}
    {readFailed && <Notice inline priority={10} title="Could not check what is missing" details={readFailed} actions={<Button variant="secondary" onClick={() => setRound(value => value + 1)}>Try again</Button>}>{plainProblem(readFailed).text}</Notice>}
    {error && <Notice inline priority={10} title="The download did not start" details={error} actions={<Button data-once variant="secondary" disabled={busy || !choice?.room} onClick={() => void start()}>Try again</Button>}>{plainProblem(error).text}</Notice>}
  </Dialog>;
}

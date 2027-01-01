/** Use on my phone, in Settings on the computer (server/phone-door.ts): the switch, the code to pair a phone and the
 *  paired phones. Phones only look. States: checking · off · on (no phone yet / phones) · on but not reachable ·
 *  on another network (the switch shows off until turned on here; paired phones stay listed) ·
 *  a network that cannot be recognised (the switch stays on, Try again) ·
 *  the code dialog: opening -> waiting -> connected, or expired (a new code). */
import {useCallback,useEffect,useState} from "react";
import {Smartphone} from "lucide-react";
import {Button,ConfirmDialog,DataRow,Dialog,Notice,PhoneLink,SettingsGroup,ShimmerText,Switch} from "../ds";
import {workspacePath,type Call} from "./api";
import {reasonWords} from "./problems";

type Device={id:string;name:string;createdAt:string;lastUsedAt:string;addressChanged:boolean};
type Status={on:boolean;problem:"no-network"|"other-network"|"unknown-network"|"port"|"no-build"|null;code:"none"|"waiting"|"expired"|"paired";devices:Device[]};
type Failure={title:string;raw:string};
const PROBLEMS={"other-network":"This computer is on another network. Turn it on again to use your phone here.",
  "no-network":"This computer is not on a home network, so your phone cannot reach it. It connects again by itself when the network is back.",
  port:"The phone connection could not start. Turn this off and on again.",
  "unknown-network":"CreativeField could not recognise this network. Check the Wi-Fi and try again.",
  "no-build":"This copy of the app is missing its screens. Install it again."};
const POLL_MS=2_000;

export function PhoneDoorSettings({call,workspaceId}:{call:Call;workspaceId:string}){
  const [status,setStatus]=useState<Status|null>(null),[failure,setFailure]=useState<Failure|null>(null),[busy,setBusy]=useState(false);
  const [connecting,setConnecting]=useState(false),[removing,setRemoving]=useState<Device|null>(null),[turningOff,setTurningOff]=useState(false);
  const path=useCallback((rest="")=>workspacePath(workspaceId,`phone-door${rest}`),[workspaceId]);
  const load=useCallback(()=>call<Status>(path()).then(next=>{setStatus(next);setFailure(null);}).catch(e=>setFailure({title:"The phone settings did not load",raw:(e as Error).message})),[call,path]);
  useEffect(()=>{void load();},[load]);
  async function change(work:()=>Promise<unknown>,title:string){
    setBusy(true);setFailure(null);
    try{await work();await load();}catch(e){setFailure({title,raw:(e as Error).message});}finally{setBusy(false);}
  }
  const turn=(on:boolean)=>change(()=>call(path(),on?"POST":"DELETE"),on?"Your phone cannot connect yet":"It is still on");
  return <>
    {failure&&<Notice here priority={60} title={failure.title} details={failure.raw} actions={<Button variant="secondary" disabled={busy} onClick={()=>void load()}>Try again</Button>}>{reasonWords(failure.raw)}</Notice>}
    {!status?!failure&&<ShimmerText>Checking</ShimmerText>:<>
      <SettingsGroup><DataRow title="Use on my phone"
        description={status.on?"See your projects and files on your phone. Use it at home, not on public Wi-Fi.":"Use it at home, and if Windows asks, allow private networks only."}
        actions={<Switch label="Use on my phone" checked={status.on&&status.problem!=="other-network"} disabled={busy}
          onChange={on=>{if(!on&&status.devices.length)setTurningOff(true);else void turn(on);}}/>}/></SettingsGroup>
      {status.on&&status.problem&&<Notice here priority={40} title="Your phone cannot reach this computer" actions={status.problem==="other-network"?undefined:<Button variant="secondary" disabled={busy} onClick={()=>void load()}>Try again</Button>}>{PROBLEMS[status.problem]}</Notice>}
      {status.on&&status.devices.some(device=>device.addressChanged)&&<Notice here tone="info" title="This computer's address changed">Choose Connect a phone and scan the new code.</Notice>}
      {status.on&&(status.devices.length>0||!status.problem)&&<SettingsGroup label="Phones">
        {status.devices.map(device=><PhoneRow key={device.id} device={device} busy={busy} onRemove={()=>setRemoving(device)}/>)}
        {!status.problem&&<DataRow title="Connect a phone" disabled={busy} onOpen={()=>setConnecting(true)}/>}
      </SettingsGroup>}
    </>}
    {connecting&&<ConnectPhone call={call} path={path} onClose={()=>{setConnecting(false);void load();}}/>}
    <ConfirmDialog open={!!removing} title={`Remove ${removing?.name??"this phone"}?`} text="It can no longer look at your files. You can connect it again with a new code." confirmLabel="Remove" busy={busy}
      onCancel={()=>setRemoving(null)} onConfirm={()=>{const device=removing;setRemoving(null);if(device)void change(()=>call(path(`/devices/${device.id}`),"DELETE"),"The phone was not removed");}}/>
    <ConfirmDialog open={turningOff} title="Turn off Use on my phone?" text="Every connected phone is disconnected. To use one again, scan a new code." confirmLabel="Turn off" busy={busy}
      onCancel={()=>setTurningOff(false)} onConfirm={()=>{setTurningOff(false);void turn(false);}}/>
  </>;
}

/** One paired phone. When it was last used stands under its name: beside it, a narrow screen squeezed the name. */
export function PhoneRow({device,busy,onRemove}:{device:Pick<Device,"name"|"lastUsedAt">;busy?:boolean;onRemove:()=>void}){
  return <DataRow icon={<Smartphone size={18}/>} title={device.name} description={`Last used ${new Date(device.lastUsedAt).toLocaleDateString()}`} actions={<Button variant="ghost" disabled={busy} onClick={onRemove}>Remove</Button>}/>;
}

function ConnectPhone({call,path,onClose}:{call:Call;path:(rest?:string)=>string;onClose:()=>void}){
  const [url,setUrl]=useState(""),[state,setState]=useState<Status["code"]>("none"),[error,setError]=useState(""),[round,setRound]=useState(0);
  useEffect(()=>{
    let live=true,timer:ReturnType<typeof setTimeout>|undefined;
    setUrl("");setState("none");setError("");
    const poll=()=>{timer=setTimeout(()=>void call<Status>(path()).then(status=>{if(!live)return;setState(status.code);if(status.code==="waiting")poll();}).catch(()=>{if(live)poll();}),POLL_MS);};
    void call<{url:string}>(path("/code"),"POST").then(made=>{if(!live)return;setUrl(made.url);setState("waiting");poll();}).catch(e=>{if(live)setError((e as Error).message);});
    return()=>{live=false;if(timer)clearTimeout(timer);};
  },[call,path,round]);
  const again=<Button variant="secondary" onClick={()=>setRound(n=>n+1)}>Make a new code</Button>;
  const paired=state==="paired";
  return <Dialog open title="Connect a phone" className="ds-dialog--compact" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
    {error?<Notice here title="The code was not made" details={error} actions={again}>{reasonWords(error)}</Notice>
    :state==="expired"?<Notice here tone="info" title="This code has expired" actions={again}>A code works for 5 minutes.</Notice>
    :<PhoneLink url={paired?"":url} state={paired?"arrived":url?"waiting":"opening"}
      line="Scan with your phone's camera on the same Wi-Fi, then tap Connect."
      status={paired?"Your phone is connected":url?"Waiting for your phone":"Making a code"}
      note="The code works once, for 5 minutes. If your phone cannot open it, allow CreativeField on private networks in Windows Firewall."/>}
  </Dialog>;
}

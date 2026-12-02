/** Upload from phone (canvas Insert menu, rule 81): asks the studio for a phone link (server/phone-upload.ts), shows it
 *  as a QR code, and places every picture or clip that arrives on the board. Closing the dialog ends the link. */
import {useEffect,useRef,useState} from "react";
import {Button,Dialog,Meta,Notice,QrCode,ShimmerText} from "../../ds";
import {workspacePath,type Call} from "../api";

type Link={token:string;url:string;expiresAt:string};
type Received={id:string;mediaType:string};

export function PhoneUploadDialog({call,workspaceId,projectId,onArrived,onClose}:{
  call:Call;workspaceId:string;projectId:string;
  /** One file from the phone, already stored in the project: place it on the board. */onArrived:(item:Received)=>void;onClose:()=>void;
}){
  const [link,setLink]=useState<Link|null>(null),[error,setError]=useState(""),[count,setCount]=useState(0);
  const seen=useRef(new Set<string>()),arrived=useRef(onArrived);arrived.current=onArrived;
  useEffect(()=>{
    let token="",stopped=false,timer:ReturnType<typeof setTimeout>|undefined;
    const poll=async()=>{
      if(stopped||!token)return;
      try{
        const state=await call<{received:Received[];ended:boolean}>(workspacePath(workspaceId,`phone-upload/${token}`));
        for(const item of state.received)if(!seen.current.has(item.id)){seen.current.add(item.id);arrived.current(item);}
        setCount(seen.current.size);
        if(state.ended){setError("This link has ended. Close and open Upload from phone again.");return;}
      }catch(e){setError((e as Error).message);return;}
      timer=setTimeout(()=>void poll(),2000);
    };
    void call<Link>(workspacePath(workspaceId,"phone-upload"),"POST",{projectId})
      .then(made=>{if(stopped)return void call(workspacePath(workspaceId,`phone-upload/${made.token}`),"DELETE").catch(()=>{});token=made.token;setLink(made);void poll();})
      .catch(e=>setError((e as Error).message));
    return()=>{stopped=true;if(timer)clearTimeout(timer);if(token)void call(workspacePath(workspaceId,`phone-upload/${token}`),"DELETE").catch(()=>{});};
  },[call,workspaceId,projectId]);
  return <Dialog open title="Upload from phone" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
    {error?<Notice inline title="The phone link did not open">{error}</Notice>
      :link?<>
        <QrCode value={link.url} label="Phone link: scan it with the phone's camera" size={200}/>
        <Meta>Scan with your phone's camera while it is on the same Wi-Fi. The link works for 15 minutes and closes with this window.</Meta>
        <Meta>{count?`${count} ${count===1?"file":"files"} on the board`:<ShimmerText>Waiting for the phone</ShimmerText>}</Meta>
      </>:<Meta><ShimmerText>Opening a link for your phone</ShimmerText></Meta>}
  </Dialog>;
}

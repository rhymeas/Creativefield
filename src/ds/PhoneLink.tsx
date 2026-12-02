/** Upload from phone (rule 81): the phone link as one calm card. The QR on a white tile, one line on how to use it,
 *  and one status line that says what is happening: opening, waiting for the phone, or what has arrived (with small
 *  previews). Used inside a compact Dialog (`className="ds-dialog--compact"`). */
import type {ReactNode} from "react";
import {QrCode} from "./QrCode";
import "./phone-link.css";

export type PhoneLinkState="opening"|"waiting"|"arrived"|"ended";

export function PhoneLink({url,state,count=0,previews=[],note}:{
  /** The phone's link; empty while it is being opened. */url:string;state:PhoneLinkState;
  /** Files that reached the board so far, with up to four small previews (image URLs). */count?:number;previews?:string[];
  /** One quiet line under the status (how long the link lives). */note?:ReactNode;
}){
  const status=state==="opening"?"Opening a link for your phone":state==="ended"?"This link has ended":state==="arrived"?`${count} ${count===1?"file":"files"} on your board`:"Waiting for your phone";
  return <div className="ds-phonelink" data-state={state}>
    <div className="ds-phonelink__qr">{url?<QrCode value={url} label="Phone link: scan it with the phone's camera" size={184}/>:<span className="ds-phonelink__qr-wait" aria-hidden/>}</div>
    <p className="ds-phonelink__line">Scan with your phone's camera, on the same Wi-Fi.</p>
    <div className="ds-phonelink__status" role="status"><span className="ds-phonelink__dot" aria-hidden/>{status}</div>
    {previews.length>0&&<div className="ds-phonelink__previews">{previews.slice(0,4).map((src,i)=><img key={src+i} src={src} alt="" draggable={false}/>)}</div>}
    {note&&<p className="ds-phonelink__note">{note}</p>}
  </div>;
}

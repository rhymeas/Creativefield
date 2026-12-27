import {useEffect,useState} from "react";

/** The send itself: the server checks the request and prepares its files before the run exists, and reports nothing
 *  until it answers. So the words stay plain and the only number is the real time passed (user 2026-12-27: ten
 *  seconds of "Sending…" looked stuck). */
export const sendingLabel=(seconds:number)=>seconds<2?"Sending…":`Getting ready · ${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,"0")}`;

export function useSendingLabel(sending:boolean):string{
  const [seconds,setSeconds]=useState(0);
  useEffect(()=>{
    if(!sending){setSeconds(0);return;}
    const from=Date.now(),timer=setInterval(()=>setSeconds(Math.floor((Date.now()-from)/1000)),500);
    return()=>clearInterval(timer);
  },[sending]);
  return sendingLabel(seconds);
}

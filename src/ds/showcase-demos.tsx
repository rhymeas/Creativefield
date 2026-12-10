import type {ComponentProps,FunctionComponent} from "react";
import {Button,useToast} from "./index";

/* Small #ds showcase demos (hooks only: every DS component stays named in Showcase.tsx), in their own file so Showcase.tsx does not grow past its size. */

export function ToastDemo(){
  const toast=useToast();
  return <Button variant="secondary" onClick={()=>toast("Saved")}>Show toast</Button>;
}

/** ClampText: a prompt at body size, and quiet for a description or a reason (L3), cut to one line with Show all. */
export function ClampTextDemo({Clamp,text}:{Clamp:FunctionComponent<ComponentProps<typeof import("./components").ClampText>>;text:string}){
  return <><Clamp text={text} lines={3} title="Prompt" /><Clamp quiet text={text} lines={1} title="Description" /></>;
}

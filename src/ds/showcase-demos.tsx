import {Button,useToast} from "./index";

/* Small #ds showcase demos (hooks only: every DS component stays named in Showcase.tsx), in their own file so Showcase.tsx does not grow past its size. */

export function ToastDemo(){
  const toast=useToast();
  return <Button variant="secondary" onClick={()=>toast("Saved")}>Show toast</Button>;
}

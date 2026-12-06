/* Problems have one place (rule 36), and it belongs to the screen in front. A screen that stays mounted while hidden
   (the team app's kept screens) is wrapped in a muted ProblemScope: its Notices render in place, inside the hidden
   screen, instead of in the ProblemBar, and come back to the bar when the screen is shown again. */
import {useContext,useMemo,type ReactNode} from "react";
import {ProblemContext} from "./components";

const NOOP=()=>{};
export function ProblemScope({muted,children}:{muted:boolean;children:ReactNode}){
  const outer=useContext(ProblemContext);
  const value=useMemo(()=>muted?{slot:null,setSlot:NOOP}:outer,[muted,outer]);
  return <ProblemContext.Provider value={value}>{children}</ProblemContext.Provider>;
}

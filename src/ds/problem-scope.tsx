/* Problems have one place (rule 36), and it belongs to the screen in front. A screen that stays mounted while hidden
   (the team app's kept screens) is wrapped in a muted ProblemScope: its Notices render in place, inside the hidden
   screen, instead of in the ProblemBar, and come back to the bar when the screen is shown again. */
import {createContext,useContext,useMemo,type ReactNode} from "react";
import {ProblemContext} from "./components";

const NOOP=()=>{};
const Hidden=createContext(false);
/** Whether this part of the app is a kept screen that is hidden right now: it must not speak for the screen in front. */
export const useScreenHidden=()=>useContext(Hidden);
export function ProblemScope({muted,children}:{muted:boolean;children:ReactNode}){
  const outer=useContext(ProblemContext);
  const value=useMemo(()=>muted?{slot:null,setSlot:NOOP}:outer,[muted,outer]);
  return <Hidden.Provider value={muted}><ProblemContext.Provider value={value}>{children}</ProblemContext.Provider></Hidden.Provider>;
}

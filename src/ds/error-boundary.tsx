/* The one crash page (rule 36): a screen that throws shows a page card instead of a blank window. A screen whose
   code is gone because CreativeField was updated reloads once by itself, never twice in a row. */
import {Component,type ReactNode} from "react";
import {ProblemCard} from "./problem-card";

const RELOADED="cf:reloaded-for-update";
const QUIET_MS=5*60_000;

export const isUpdateError=(error:unknown)=>/dynamically imported module|Importing a module script failed|Unable to preload CSS|Loading (CSS )?chunk \S+ failed|ChunkLoadError/i.test(error instanceof Error?`${error.name} ${error.message}`:String(error));

/** True once, then false for five minutes. Without storage nothing reloads by itself, so it can never loop. */
export function mayReloadForUpdate(storage:Pick<Storage,"getItem"|"setItem">|undefined,now=Date.now()):boolean{
  try{
    const last=Number(storage?.getItem(RELOADED));
    if(!storage||(last&&now-last<QUIET_MS))return false;
    storage.setItem(RELOADED,String(now));
    return true;
  }catch{return false;}
}

export class ErrorBoundary extends Component<{children:ReactNode;/** It stands for the whole window. */full?:boolean;reload?:()=>void},{error:unknown;failed:boolean}>{
  state={error:null as unknown,failed:false};
  static getDerivedStateFromError(error:unknown){return{error,failed:true};}
  private reload=()=>(this.props.reload??(()=>location.reload()))();
  componentDidCatch(error:unknown){
    let storage:Storage|undefined;
    try{storage=window.sessionStorage;}catch{/* blocked storage: the card's button reloads */}
    if(isUpdateError(error)&&mayReloadForUpdate(storage))this.reload();
  }
  render(){
    if(!this.state.failed)return this.props.children;
    const {error}=this.state,updated=isUpdateError(error);
    return <div className={this.props.full?"ds-crash ds-crash--full":"ds-crash"}>
      <ProblemCard size="page" tone={updated?"needs":"failed"} role="alert"
        title={updated?"CreativeField was updated":"This page stopped working"}
        text={updated?"Reload to open the new version. Your finished work is safe.":"Your finished work is safe."}
        action={{label:"Reload",onClick:this.reload}}
        details={error instanceof Error?error.stack||`${error.name}: ${error.message}`:String(error)}/>
    </div>;
  }
}

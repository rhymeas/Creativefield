/* Something the person pressed that failed (rule 36): what it was, why, and the same press again, shown in a card
   where they pressed. One hook for the screens here, so none of them words it its own way. */
import {useRef,useState} from "react";
import {ProblemCard} from "../ds/problem-card";
import {plainProblem} from "./problems";

/** The press as it is today. A "Try again" kept on the card from an older render would not see the request saved for
    the first try, and would send it a second time under a new key: two jobs, and on a cloud model two bills. */
export function useLatest<A extends unknown[],R>(press:(...args:A)=>R):(...args:A)=>R{
  const latest=useRef(press);latest.current=press;
  const stable=useRef((...args:A)=>latest.current(...args));
  return stable.current;
}

/** One press, one request key: the card's Try again after a lost answer sends the same key, so nothing starts twice. */
export function withKey<R>(run:(key:string)=>R):()=>R{const key=crypto.randomUUID();return()=>run(key);}

export type ActionProblem={/** Where it was pressed: a run's id, a field's name, or "" for the screen's own place. */at:string;title:string;raw:string;again?:()=>void};

export function useActionProblem(){
  const [problem,setProblem]=useState<ActionProblem>();
  const clear=()=>setProblem(undefined);
  const fail=(title:string,raw:string,again?:()=>void,at="")=>setProblem({at,title,raw,again});
  /** Runs the press; if it fails, says so with a way to press it again. */
  async function act(title:string,run:()=>Promise<unknown>,at=""){
    clear();
    try{await run();}catch(error){fail(title,(error as Error).message,()=>void act(title,run,at),at);}
  }
  const card=(at="")=>problem?.at===at?<ProblemCard title={problem.title} text={plainProblem(problem.raw).text} details={problem.raw} action={problem.again&&{label:"Try again",onClick:problem.again}} onDismiss={clear}/>:null;
  return {problem,act,fail,clear,card};
}

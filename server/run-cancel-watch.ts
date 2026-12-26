import type {Pool} from "pg";

/** The run ledger supplies cancellation, rather than a process-local AbortSignal: `signal` aborts once the run is
 *  asked to stop. Never interrupt the worker globally: another user may have work in its queue. Call `stop` when done. */
export function watchRunCancel(pool:Pool,run:{workspace_id:string;id:string}):{signal:AbortSignal;stop:()=>void}{
  const controller=new AbortController();
  let checking=false;
  const timer=setInterval(()=>{
    if(checking)return;
    checking=true;
    void pool.query("SELECT state FROM runs WHERE workspace_id=$1 AND id=$2",[run.workspace_id,run.id])
      .then(result=>{if(["cancel_requested","canceled"].includes(result.rows[0]?.state))controller.abort();})
      .catch(()=>{}).finally(()=>{checking=false;});
  },1500);
  timer.unref();
  return {signal:controller.signal,stop:()=>clearInterval(timer)};
}

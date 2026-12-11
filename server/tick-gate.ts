/** One reconcile pass at a time. `run()` is the timer's call: while a pass is in flight it joins that pass
 *  (overlapping timer ticks are dropped, as before). `request()` is an event's call, such as a ComfyUI job that just
 *  finished: it is never dropped. When a pass is in flight, exactly one more pass follows it, so the finished job is
 *  picked up at once instead of at the next timer tick. */
export class TickGate{
  private inFlight:Promise<void>|null=null;
  private again=false;
  constructor(private readonly work:()=>Promise<void>,private readonly stopped:()=>boolean=()=>false){}
  /** The pass in flight, if any (for a clean shutdown). */
  get current():Promise<void>|null{return this.inFlight;}
  run():Promise<void>{
    if(this.stopped())return Promise.resolve();
    if(this.inFlight)return this.inFlight;
    this.inFlight=this.loop().finally(()=>{this.inFlight=null;});
    return this.inFlight;
  }
  request():Promise<void>{
    if(this.inFlight&&!this.stopped()){this.again=true;return this.inFlight;}
    return this.run();
  }
  private async loop():Promise<void>{
    let failure:unknown,failed=false;
    do{
      this.again=false;failed=false;
      try{await this.work();}catch(error){failure=error;failed=true;}
    }while(this.again&&!this.stopped());
    if(failed)throw failure;
  }
}

/** A run that was just saved as pending gets a pass now instead of at the next timer tick (up to 2 s later, about
 *  1 s on average; a Decompose makes 4-14 runs, user 2026-12-11 "faster"). Returns the run unchanged. */
export function startSoon<T>(gate:{request():Promise<void>},run:T):T{
  if((run as {state?:unknown}|null)?.state==="pending")void gate.request().catch(()=>{});
  return run;
}

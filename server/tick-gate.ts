/** One reconcile pass at a time. `run()` is the timer's call: while a pass is in flight it joins that pass
 *  (overlapping timer ticks are dropped, as before). `request()` is an event's call, such as a ComfyUI job that just
 *  finished: it is never dropped. When a pass is in flight, exactly one more pass follows it, so the finished job is
 *  picked up at once instead of at the next timer tick. */
export class TickGate{
  /** True once the server's timer drives this gate (server/main.ts). A test or script that drives passes itself with
   *  tick() leaves it false, so saving a run never starts an extra pass behind its back (startSoon). */
  live=false;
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
 *  1 s on average; a Decompose makes 4-14 runs, user 2026-12-11 "faster"). Only on a gate the timer drives (`live`).
 *  Returns the run unchanged. */
export function startSoon<T>(gate:{request():Promise<void>;live?:boolean},run:T):T{
  if(gate.live&&(run as {state?:unknown}|null)?.state==="pending")void gate.request().catch(()=>{});
  return run;
}

export interface AdaptiveLoopOptions {
  /** Delay before the next pass when work returned `true` or `void`. */
  activeMs: number;
  /** Optional delay before the next pass when work explicitly returned `false`. Defaults to `activeMs`. */
  idleMs?: number;
  /** Optional error hook; errors are otherwise caught so the loop keeps running. */
  onError?: (error: unknown) => void;
}

export interface AdaptiveLoopHandle {
  stop: () => void;
  wake: () => void;
  isRunning: () => boolean;
}

/** Runs `work` repeatedly with chained `setTimeout` so slow passes never stack or overlap.
 *  Returning `false` backs off to `idleMs` (when configured); `true` or `void` keeps `activeMs`.
 *  `wake()` cancels any pending timer and schedules an immediate pass unless stopped or already running. */
export function startAdaptiveLoop(
  work: () => Promise<boolean | void>,
  options: AdaptiveLoopOptions,
): AdaptiveLoopHandle {
  const activeMs = Number.isFinite(options.activeMs) ? Math.max(0, options.activeMs) : 0;
  const idleMs = options.idleMs !== undefined && Number.isFinite(options.idleMs) ? Math.max(0, options.idleMs) : activeMs;
  let stopped = false;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = (delayMs: number) => {
    if (stopped) return;
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      void runOnce();
    }, delayMs);
  };

  const runOnce = async () => {
    if (stopped || running) return;
    running = true;
    let delayMs = activeMs;
    try {
      const result = await work();
      if (result === false) delayMs = idleMs;
    } catch (error) {
      options.onError?.(error);
    } finally {
      running = false;
      schedule(delayMs);
    }
  };

  schedule(activeMs);

  return {
    stop() {
      stopped = true;
      clearTimer();
    },
    wake() {
      if (stopped || running) return;
      schedule(0);
    },
    isRunning() {
      return running;
    },
  };
}

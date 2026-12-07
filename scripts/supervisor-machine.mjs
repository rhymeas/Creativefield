/* The worker supervisor's decisions, as a pure function of events and time ( pass 2,).
   scripts/worker-supervisor.mjs feeds it events and carries out its actions; tests drive it on a fake clock.

   States:
     starting    ComfyUI was started; it has START_GRACE_MS to answer /system_stats.
     running     it answers.
     restarting  stopped; started again at `startAt` (backoff BACKOFF_MS[n] for the n-th restart in the window).
     given_up    CEILING restarts within WINDOW_MS already happened: no more restarts until a person restarts the
                 supervisor (sticky; a bricked driver must not make it thrash all night). Heartbeats go on.
   Restart triggers, and only these: ComfyUI exited; it stopped answering for HUNG_MS while running (or never answered
   within START_GRACE_MS of starting); the app's restart signal for a failure not handled before (`after`); a job that
   ran for JOB_HUNG_MS without any sign of life ("work" events: no graphics card or processor load, machine-load.mjs,
   and no new line in the worker's log). That last one is a job on a dead card: it answers, ignores cancel and holds
   the card forever (2026-12-06, a GPU fault 36 minutes before anyone saw it). Whoever sent the job (the app, the
   quality bench, another program), the restart frees the card; the app runs a job lost this way once more by itself
   (broken-worker.ts retryLostJob). Unknown load (no nvidia-smi) never counts as idle.
   Forbidden: a restart while restarting or starting-before-grace; a restart past the ceiling; matching error text here
   (the app classifies failures, server/broken-worker.ts; this only acts on its signal). */
export const BACKOFF_MS = [10_000, 30_000, 90_000];
export const CEILING = 3;
export const WINDOW_MS = 15 * 60_000;
export const HUNG_MS = 90_000;
export const START_GRACE_MS = 5 * 60_000;
export const JOB_HUNG_MS = Number(process.env.SUPERVISOR_JOB_HUNG_MS ?? 4 * 60_000);

/** The state before anything happened; the runner starts ComfyUI and then sends {type: "started"}. */
export function initial(now) {
  return {phase: "starting", startedAt: now, lastAnswerAt: null, restarts: 0, recent: [], handled: [], reason: undefined, startAt: undefined, idleSince: null};
}

/** One event in, the next state and the actions to carry out (stop ComfyUI, start it at a time). */
export function step(state, event) {
  const now = event.now;
  switch (event.type) {
    case "started":
      return {state: {...state, phase: "starting", startedAt: now, startAt: undefined, idleSince: null}, actions: []};
    case "work": {
      // running: a job is in ComfyUI's running slot; alive: load or log output since the last look (null = unknown)
      if (state.phase !== "running" || !event.running || event.alive !== false) return {state: {...state, idleSince: null}, actions: []};
      const idleSince = state.idleSince ?? now;
      if (now - idleSince < JOB_HUNG_MS) return {state: {...state, idleSince}, actions: []};
      return restart({...state, idleSince: null}, now, `A job hung for ${Math.round(JOB_HUNG_MS / 60_000)} minutes with the graphics card and processor idle and no worker output (a dead GPU job ignores cancel)`);
    }
    case "probe": {
      if (event.answering) {
        const phase = state.phase === "starting" ? "running" : state.phase;
        return {state: {...state, phase, lastAnswerAt: now}, actions: []};
      }
      if (state.phase === "running" && now - (state.lastAnswerAt ?? now) >= HUNG_MS)
        return restart(state, now, `ComfyUI stopped answering for ${HUNG_MS / 1000} s`);
      if (state.phase === "starting" && now - state.startedAt >= START_GRACE_MS)
        return restart(state, now, `ComfyUI did not answer within ${START_GRACE_MS / 60_000} minutes of starting`);
      return {state, actions: []};
    }
    case "exited":
      // An exit the supervisor caused itself (while restarting) is not a new failure.
      if (state.phase === "restarting" || state.phase === "given_up") return {state, actions: []};
      return restart(state, now, `ComfyUI exited${event.code === undefined || event.code === null ? "" : ` (code ${event.code})`}`);
    case "signal": {
      if (!event.after || state.handled.includes(event.after)) return {state, actions: []};
      const handled = [...state.handled, event.after].slice(-20);
      return restart({...state, handled}, now, event.reason || "The app asked for a restart after a broken run");
    }
    case "tick":
      if (state.phase === "restarting" && state.startAt !== undefined && now >= state.startAt)
        return {state: {...state, startAt: undefined}, actions: [{type: "start"}]};
      return {state, actions: []};
    default:
      return {state, actions: []};
  }
}

function restart(state, now, reason) {
  if (state.phase === "given_up" || state.phase === "restarting") return {state, actions: []};
  const recent = state.recent.filter(at => now - at < WINDOW_MS);
  if (recent.length >= CEILING)
    return {state: {...state, recent, phase: "given_up", reason: `${reason}. It was restarted ${CEILING} times in ${WINDOW_MS / 60_000} minutes, so the supervisor stopped trying: restart the computer or check the graphics driver, then start the supervisor again.`}, actions: []};
  const startAt = now + BACKOFF_MS[Math.min(recent.length, BACKOFF_MS.length - 1)];
  return {state: {...state, phase: "restarting", recent: [...recent, now], restarts: state.restarts + 1, reason, startAt}, actions: [{type: "stop"}]};
}

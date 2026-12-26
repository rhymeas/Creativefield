import {workspacePath,type Call,type Run} from "./api";

/** How often a screen that waits for its own picture run asks whether it finished. The server picks a
 *  finished ComfyUI job up within about half a second; a 2 s poll of the whole run list added up to 2 s more before
 *  the result showed. Ask for the one run (`runs/:id`, one row), so the faster poll stays cheap. */
export const RUN_POLL_MS = 500;

/** How long a wait keeps asking while every poll fails, before it gives up. */
export const RUN_POLL_GRACE_MS = 90_000;
const ENDED = ["succeeded", "failed", "canceled"];

/** Waits for one run to end. States: waiting (polls answer) and retrying (a poll failed: the server restarting, the
 *  session being renewed, the network). A failed poll is asked again, because the run goes on at the server; only
 *  failing without a break for RUN_POLL_GRACE_MS throws the last error. Null when `alive` turns false. */
export async function waitForRun<T extends {state: string}>(read: () => Promise<T | null | undefined>, alive: () => boolean, seen?: (run: T) => void,
  o: {pollMs?: number; graceMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void>} = {}): Promise<T | null> {
  const now = o.now ?? Date.now, sleep = o.sleep ?? ((ms: number) => new Promise<void>(done => setTimeout(done, ms)));
  let failingSince: number | null = null;
  while (alive()) {
    await sleep(o.pollMs ?? RUN_POLL_MS);
    let found: T | null | undefined;
    try { found = await read(); failingSince = null; }
    catch (error) {
      failingSince ??= now();
      if (now() - failingSince >= (o.graceMs ?? RUN_POLL_GRACE_MS)) throw error;
      continue;
    }
    if (found) seen?.(found);
    if (found && ENDED.includes(found.state)) return found;
  }
  return null;
}

/** One run, asked by its id until it ends: the wait every screen uses (canvas, chat drop, 3D steps, FotoField through
 *  waitForRun above). It used to be a second loop in canvas/subject.ts that gave up on the first failed poll. `seen`
 *  hears the run as given and each state read on the way. */
export async function awaitRun(call:Call,workspaceId:string,run:Run,pollMs=RUN_POLL_MS,seen?:(run:Run)=>void):Promise<Run>{
  seen?.(run);
  if(ENDED.includes(run.state))return run;
  return (await waitForRun(()=>call<Run>(workspacePath(workspaceId,`runs/${encodeURIComponent(run.id)}`)),()=>true,seen,{pollMs}))!;
}

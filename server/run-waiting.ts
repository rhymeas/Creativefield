import {signInWait,waitingForSignIn} from "./cloud-key-wait";
import {toolsWaitNote} from "./tools-wait";
import {workerBreaker} from "./worker-breaker";

/** Why a run has not started yet, or why its finished result is not there yet (tools-wait.ts), for every place that shows a run: the single run (`GET runs/:id`, what
 *  FotoField polls), the live preview payload and the Jobs feed. One answer, so the screens never disagree.
 *  A worker being started again wins over memory: it is the longer wait and the one the person can see happen. */
export type RunWaiting = {waiting?: "memory" | "worker" | "signin" | "tools"; waitingNote?: string; waitingOnYou?: boolean};
export type MemoryWaits = {waitingForMemory(id: string): boolean; memoryNote(id: string): string | undefined};

export function runWaiting(memory: MemoryWaits, id: string, state: string, viewer?: string): RunWaiting {
  const tools = toolsWaitNote(id, state);
  if (tools) return {waiting: "tools", waitingNote: tools};
  if (state !== "pending") return {};
  if (waitingForSignIn(id)) return {waiting: "signin", ...signInWait(id, viewer)};
  if (workerBreaker.waitingForWorker(id)) return {waiting: "worker"};
  if (!memory.waitingForMemory(id)) return {};
  const note = memory.memoryNote(id);
  return {waiting: "memory", ...(note ? {waitingNote: note} : {})};
}

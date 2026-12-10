import {workerBreaker} from "./worker-breaker";

/** Why a pending run has not started yet, for every place that shows a run: the single run (`GET runs/:id`, what
 *  FotoField polls), the live preview payload and the Jobs feed. One answer, so the screens never disagree.
 *  A worker being started again wins over memory: it is the longer wait and the one the person can see happen. */
export type RunWaiting = {waiting?: "memory" | "worker"; waitingNote?: string};
type MemoryWaits = {waitingForMemory(id: string): boolean; memoryNote(id: string): string | undefined};

export function runWaiting(memory: MemoryWaits, id: string, state: string): RunWaiting {
  if (state !== "pending") return {};
  if (workerBreaker.waitingForWorker(id)) return {waiting: "worker"};
  if (!memory.waitingForMemory(id)) return {};
  const note = memory.memoryNote(id);
  return {waiting: "memory", ...(note ? {waitingNote: note} : {})};
}

import { useEffect, useSyncExternalStore } from "react";
import { Working } from "../../ds";
import { runWaitLabel } from "../../team/state";

/** FotoField's working line names why its run has not started yet (memory being freed, the worker starting again),
 *  the same words the Jobs list and run tiles use (runWaitLabel), instead of always "ComfyUI is generating"; and
 *  "Sharpening faces" while the finished still's small faces are redrawn (refined-output.ts).
 *  The editor runs one AI action at a time, so one value is enough: its run poll reports each answer here. */
const labels = { ...runWaitLabel, faces: "Sharpening faces" } as const;
type Waiting = keyof typeof labels | undefined;
let current: Waiting;
const listeners = new Set<() => void>();
const set = (value: Waiting) => { if (value === current) return; current = value; listeners.forEach(listen => listen()); };

/** Called with every answer of the editor's run poll. */
export function noteRunWait(run: { state: string; waiting?: unknown }) {
  set(run.state === "pending" && typeof run.waiting === "string" && run.waiting in labels ? run.waiting as Waiting : undefined);
}

export function runWaitHint(waiting: Waiting) { return waiting ? labels[waiting] : "ComfyUI is generating"; }

export function AiWorking({ label }: { label: string }) {
  const waiting = useSyncExternalStore(listen => { listeners.add(listen); return () => listeners.delete(listen); }, () => current);
  useEffect(() => () => set(undefined), []); // a finished action leaves no reason behind for the next one
  return <Working label={label} hint={runWaitHint(waiting)} />;
}

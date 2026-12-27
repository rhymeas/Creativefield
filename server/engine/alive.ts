// Waiting for a ComfyUI that is starting (stall rule): as long as the program lives and shows life there is no limit,
// however slow the drive. Only silence ends the wait, and a program that has ended fails at once.
import {statSync} from "node:fs";
import {watchActivity} from "./process-bytes";

/** No line in its log, nothing read or written, no processor time for this long: it hangs (the install step's limit). */
export const SILENCE_MS = 10 * 60_000;
/** After this long the person is told that it is still loading. */
export const SLOW_AFTER_MS = 3 * 60_000;

export type Life = {/** Anything since the last look. */ moved: () => boolean; dead: () => boolean; stop: () => void};

export function lifeOf(child?: {pid?: number; exitCode: number | null}, logFile?: string): Life {
  let size = -1, io = 0, cpu = 0, active = false;
  let stop: (() => void) | undefined;
  /* The process number can arrive a moment after the start (server/comfy-install.ts). */
  const watch = () => {
    if (!stop && child?.pid) stop = watchActivity(child.pid, (nextIo, nextCpu) => {
      /* An idle program's threads tick on: only a real amount counts. */
      if (nextIo - io > 1e6 || nextCpu - cpu > 1e7) { active = true; io = nextIo; cpu = nextCpu; }
    });
  };
  watch();
  return {
    moved() {
      watch();
      let grew = false;
      if (logFile) try { const now = statSync(logFile).size; grew = now !== size; size = now; } catch { /* not written yet */ }
      const moved = grew || active;
      active = false;
      return moved;
    },
    dead: () => !!child && child.exitCode !== null,
    stop: () => stop?.(),
  };
}

export async function untilAnswers(input: {answers: () => Promise<boolean>; life: Life; pause: (ms: number) => Promise<unknown>; now?: () => number; onSlow?: () => void; silenceMs?: number}): Promise<"answers" | "dead" | "silent"> {
  const {answers, life, pause, now = Date.now, onSlow, silenceMs = SILENCE_MS} = input;
  const started = now();
  let last = started, told = false;
  try {
    for (;;) {
      if (await answers()) return "answers";
      if (life.dead()) return "dead";
      if (life.moved()) last = now();
      if (now() - last > silenceMs) return "silent";
      if (!told && now() - started >= SLOW_AFTER_MS) { told = true; onSlow?.(); }
      await pause(3000);
    }
  } finally { life.stop(); }
}

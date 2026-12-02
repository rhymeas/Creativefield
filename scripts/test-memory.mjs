/* Memory preflight for a full test run (scripts/run-tests.mjs). On a computer that also runs ComfyUI, a full suite
   against little free RAM pages to disk and ends in a cascade of media timeouts after many minutes (2026-12-02:
   12 files failed with 0.8 GB of 64 GB free). So before a full run:
   1. each local ComfyUI with an empty queue is asked to unload its models (/free); one with work queued is left alone;
   2. if free RAM is still below the floor, the run stops at once and says why, instead of failing slowly.
   Targeted runs (test files named) skip this. Settings:
     COMFYFIELD_TEST_COMFY_PORTS  local ComfyUI ports to free (default 8188,8309)
     COMFYFIELD_TEST_MIN_FREE_GB  the floor (default 12; 0 turns the gate off)
     COMFYFIELD_TEST_IGNORE_RAM=1 run anyway (the run may time out) */
import os from "node:os";

const GB = 1024 ** 3;

/** Whether the run may start, and the sentence that says why not. */
export function memoryGate({ availableBytes, minFreeGb, ignore = false }) {
  if (ignore || !(minFreeGb > 0)) return { ok: true };
  const freeGb = availableBytes / GB;
  if (freeGb >= minFreeGb) return { ok: true };
  return {
    ok: false,
    message: `Only ${freeGb.toFixed(1)} GB of RAM is free; a full test run needs ${minFreeGb} GB or its media tests time out. `
      + "Finish or stop ComfyUI work (busy workers were left alone), or run only the tests for the files you changed. "
      + "COMFYFIELD_TEST_IGNORE_RAM=1 runs anyway.",
  };
}

/** Asks each idle local ComfyUI to unload its models; returns what it did per port. */
export async function freeIdleComfy(ports, request = fetch) {
  const done = [];
  for (const port of ports) {
    const base = `http://127.0.0.1:${port}`;
    try {
      const queue = await (await request(`${base}/queue`, { signal: AbortSignal.timeout(3000) })).json();
      const busy = (queue.queue_running?.length ?? 0) + (queue.queue_pending?.length ?? 0);
      if (busy) { done.push({ port, state: "busy", jobs: busy }); continue; }
      await request(`${base}/free`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }), signal: AbortSignal.timeout(5000) });
      done.push({ port, state: "freed" });
    } catch { done.push({ port, state: "not running" }); }
  }
  return done;
}

/** A full run names no test files. */
export const isFullRun = args => !args.some(arg => !arg.startsWith("-") && /\.(test|spec)\.|^test[\\/]|[\\/]/.test(arg));

export async function preflight(args, env = process.env) {
  if (!isFullRun(args)) return { ok: true };
  const ports = (env.COMFYFIELD_TEST_COMFY_PORTS ?? "8188,8309").split(",").map(s => Number(s.trim())).filter(Boolean);
  const freed = await freeIdleComfy(ports);
  if (freed.some(f => f.state === "freed")) await new Promise(resolve => setTimeout(resolve, 3000));
  for (const f of freed) if (f.state !== "not running") console.log(`test preflight: ComfyUI :${f.port} ${f.state === "busy" ? `has ${f.jobs} job(s) queued, left alone` : "unloaded its models"}`);
  return memoryGate({ availableBytes: os.freemem(), minFreeGb: Number(env.COMFYFIELD_TEST_MIN_FREE_GB ?? 12), ignore: env.COMFYFIELD_TEST_IGNORE_RAM === "1" });
}

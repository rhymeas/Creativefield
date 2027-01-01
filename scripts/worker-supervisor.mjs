#!/usr/bin/env node
/* Worker supervisor: keeps one ComfyUI worker running on its own computer and reports to the app
   ( pass 2). The decisions are scripts/supervisor-machine.mjs; this file only carries them out.

   node scripts/worker-supervisor.mjs --app https://www.creativefield.app --worker <worker id> \
        --comfy http://127.0.0.1:8188 [--token-file <path> | token in CREATIVEFIELD_WORKER_TOKEN]
        [--cwd <folder>] [--out <stdout log>] [--err <stderr log>] [--log <supervisor log>] -- <ComfyUI command ...>

   - Starts the command and owns that process; restarts it when it exits, stops answering, holds a job that shows no
     sign of life for 4 minutes (idle card and processor, silent log: a dead GPU job, machine-load.mjs), or the app asks
     (backoff 10 s / 30 s / 90 s, at most 3 restarts in 15 minutes, then it stops trying and says so).
   - Every HEARTBEAT_MS it reports to the app, outbound only (no open port needed at home). The token file is read
     again each time, so a token the app renews is picked up without a restart. On this computer the app writes
     .comfyfield/worker-tokens/<worker id>.token by itself.
   - Never matches error text: the app decides when a worker is broken and says so in the heartbeat answer. */
import {spawn, execFile} from "node:child_process";
import {readFileSync, existsSync, appendFileSync, mkdirSync, openSync, closeSync, statSync} from "node:fs";
import {machineLoad} from "./machine-load.mjs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {JOB_HUNG_MS, initial, step} from "./supervisor-machine.mjs";
import {HOLD_DAYS, HOLD_PRUNE_MS, outputFolder, pruneHolds} from "./hold-prune.mjs";
import {lockFile, takeLock} from "./supervisor-lock.mjs";
import {systemStats} from "./comfy-system-stats.mjs";

const HEARTBEAT_MS = Number(process.env.SUPERVISOR_HEARTBEAT_MS ?? 30_000);
const PROBE_MS = Number(process.env.SUPERVISOR_PROBE_MS ?? 5_000);
const WORK_MS = Number(process.env.SUPERVISOR_WORK_MS ?? 15_000);
const VERSION = "1";

export function parseArgs(argv) {
  const split = argv.indexOf("--"), own = split < 0 ? argv : argv.slice(0, split), command = split < 0 ? [] : argv.slice(split + 1);
  const value = name => { const at = own.indexOf(`--${name}`); return at >= 0 ? own[at + 1] : undefined; };
  const options = {app: value("app"), worker: value("worker"), comfy: value("comfy"), tokenFile: value("token-file"), log: value("log"),
    cwd: value("cwd"), out: value("out"), err: value("err"), command};
  const missing = ["app", "worker", "comfy"].filter(name => !options[name]);
  if (missing.length || !command.length) throw new Error(`Missing ${[...missing.map(m => `--${m}`), ...(command.length ? [] : ["-- <ComfyUI command>"])].join(", ")}`);
  // Where the app on this computer writes it (worker-heartbeat.ts tokenFolder): the app's folder, not wherever this was started.
  const home = process.env.COMFYFIELD_HOME?.trim() || path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".comfyfield");
  options.tokenFile ??= path.resolve(home, "worker-tokens", `${options.worker}.token`);
  options.lock = lockFile(path.resolve(home), options.worker);
  return options;
}

function readToken(options) {
  if (process.env.CREATIVEFIELD_WORKER_TOKEN?.trim()) return process.env.CREATIVEFIELD_WORKER_TOKEN.trim();
  return existsSync(options.tokenFile) ? readFileSync(options.tokenFile, "utf8").trim() : "";
}

export function runSupervisor(options, deps = {}) {
  const now = deps.now ?? Date.now, log = deps.log ?? (line => {
    const text = `${new Date().toISOString()} ${line}`;
    console.log(text);
    if (options.log) { mkdirSync(path.dirname(options.log), {recursive: true}); appendFileSync(options.log, `${text}\n`); }
  });
  let state = initial(now()), child = null, stopping = false, closed = false;
  const timers = [];

  const start = () => {
    const [command, ...args] = options.command;
    // ComfyUI's own output goes where it went before the supervisor (--out / --err), in its own folder (--cwd).
    const sink = file => file ? openSync(file, "a") : "ignore", out = sink(options.out), err = sink(options.err);
    try {
      child = spawn(command, args, {cwd: options.cwd, stdio: ["ignore", out, err], windowsHide: true,
        // Redirected Python logs otherwise use the Windows code page and a node printing ✓ can abort startup.
        env: {...process.env, PYTHONIOENCODING: process.env.PYTHONIOENCODING || "utf-8"},
        shell: process.platform === "win32" && /\.(cmd|bat|ps1)$/i.test(command)});
    } finally { for (const fd of [out, err]) if (typeof fd === "number") closeSync(fd); }   // the child holds its own copy
    const mine = child;
    log(`[supervisor] started ComfyUI (pid ${mine.pid})`);
    mine.on("exit", code => { if (child === mine) child = null; if (!closed) apply({type: "exited", code, now: now()}); });
    mine.on("error", error => log(`[supervisor] could not start ComfyUI: ${error.message}`));
    apply({type: "started", now: now()}, true);
  };
  const stop = () => new Promise(resolve => {
    const target = child;
    if (!target?.pid) return resolve();
    log(`[supervisor] stopping ComfyUI (pid ${target.pid})`);
    target.once("exit", () => resolve());
    if (process.platform === "win32") execFile("taskkill", ["/PID", String(target.pid), "/T", "/F"], () => {});
    else { try { process.kill(target.pid, "SIGTERM"); } catch { resolve(); } }
    setTimeout(resolve, 15_000).unref?.();
  });

  function apply(event, quiet = false) {
    const before = state.phase, {state: next, actions} = step(state, event);
    state = next;
    if (state.phase !== before && !quiet) log(`[supervisor] ${before} -> ${state.phase}${state.reason && state.phase !== "running" ? `: ${state.reason}` : ""}`);
    if (state.phase !== before) void beat();
    for (const action of actions) {
      if (action.type === "stop") { stopping = true; void stop().finally(() => { stopping = false; }); }
      if (action.type === "start" && !stopping) start();
      if (action.type === "start" && stopping) setTimeout(() => apply({type: "tick", now: now()}), 1_000);
    }
  }

  async function probe() {
    let answering = false;
    try { answering = (await systemStats(options.comfy, url => fetch(url, {signal: AbortSignal.timeout(3_000)}))).ok; } catch {}
    apply({type: "probe", answering, now: now()});
    apply({type: "tick", now: now()});
  }

  /* A job's sign of life (supervisor-machine.mjs "work"): the computer's load, or a new line in the worker's log. */
  const load = deps.load ?? machineLoad(options.comfy), logSize = () => [options.out, options.err].reduce((sum, file) => {
    try { return sum + (file ? statSync(file).size : 0); } catch { return sum; }
  }, 0);
  let lastLog = logSize();
  async function work() {
    if (state.phase !== "running") return;
    let running = false;
    try { running = ((await (await fetch(`${options.comfy}/queue`, {signal: AbortSignal.timeout(5_000)})).json()).queue_running ?? []).length > 0; } catch { return; }
    const busy = await load(), size = logSize(), wrote = size !== lastLog, quiet = state.idleSince;
    lastLog = size;
    apply({type: "work", running, alive: busy === null ? null : busy || wrote, now: now()});
    if (!quiet && state.idleSince) log(`[supervisor] the running job shows no sign of life (worker idle, log silent); restart in ${Math.round(JOB_HUNG_MS / 60_000)} minutes unless it moves`);
    if (quiet && !state.idleSince && state.phase === "running") log(`[supervisor] the job moves again (${busy === null ? "load unknown" : busy ? "worker busy" : wrote ? "log output" : "nothing running"})`);
  }

  async function beat() {
    const token = readToken(options);
    if (!token) { log(`[supervisor] no token at ${options.tokenFile}; heartbeat skipped`); return; }
    try {
      const response = await fetch(`${options.app.replace(/\/$/, "")}/api/v1/worker-heartbeat`, {
        method: "POST", signal: AbortSignal.timeout(10_000),
        headers: {"content-type": "application/json", authorization: `Bearer ${token}`, origin: new URL(options.app).origin},
        body: JSON.stringify({state: state.phase, comfy: {alive: !!child, answering: state.phase === "running"}, restarts: state.restarts, ...(state.reason ? {reason: state.reason.slice(0, 300)} : {}), version: VERSION}),
      });
      if (!response.ok) { log(`[supervisor] heartbeat answered ${response.status}`); return; }
      const answer = await response.json();
      if (answer.restart) apply({type: "signal", after: answer.restart.after, reason: answer.restart.reason, now: now()});
    } catch (error) { log(`[supervisor] heartbeat failed: ${error instanceof Error ? error.message : error}`); }
  }

  /* Kept drafts older than HOLD_DAYS are deleted from this worker's output folder (hold-prune.mjs,). */
  const prune = () => {
    try {
      const output = outputFolder(options.command, options.cwd), done = (deps.pruneHolds ?? pruneHolds)(output, HOLD_DAYS, now());
      if (done.files) log(`[supervisor] deleted ${done.files} kept drafts older than ${HOLD_DAYS} days (${Math.round(done.bytes / 1e6)} MB) in ${output}`);
    } catch (error) { log(`[supervisor] kept-draft cleanup failed: ${error instanceof Error ? error.message : error}`); }
  };

  start();
  prune();
  timers.push(setInterval(() => void probe(), PROBE_MS), setInterval(() => void beat(), HEARTBEAT_MS), setInterval(prune, HOLD_PRUNE_MS),
    setInterval(() => void work(), WORK_MS));
  void beat();
  return {
    state: () => state,
    close: async () => { closed = true; for (const timer of timers) clearInterval(timer); await stop(); },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    /* One supervisor per worker (supervisor-lock.mjs,): a second one would fail to start ComfyUI on the taken
       port, give up, and report "given_up" for a worker that runs fine. */
    const lock = takeLock(options.lock);
    if (!lock.held) {
      console.log(`[supervisor] worker ${options.worker} already has a supervisor${Number.isFinite(lock.pid) ? ` (pid ${lock.pid})` : ""}; this one exits and starts nothing`);
      process.exit(0);
    }
    process.on("exit", lock.release);
    const supervisor = runSupervisor(options);
    const quit = () => void supervisor.close().then(() => process.exit(0));
    process.on("SIGINT", quit); process.on("SIGTERM", quit);
  } catch (error) {
    console.error(`[supervisor] ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
}

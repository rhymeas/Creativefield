// Which ComfyUI processes this app started itself (Pad). A process is written down when it is started: id,
// start time and command line. Only a process that still matches all three, or one it runs, is this app's: everything
// else on a port (the person's own ComfyUI, also one that was found or added) is never unloaded or stopped on quitting.
// Already before the start, what is about to run is written down too (`noteLaunch`), so a quit in the first seconds,
// before the process id is known, still finds it: started within LAUNCH_MS of it, with those words in its command line.
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const KEPT = 4;
const LAUNCH_MS = 30_000;
const file = (home) => path.join(home, "engine-processes.json");
const portOf = (origin) => new URL(origin).port || "80";
const read = (home) => { try { return JSON.parse(readFileSync(file(home), "utf8")) ?? {}; } catch { return {}; } };

/** A parent is one that started before its child: an id can have been given to a newer process. */
export const parentOf = (processes, one) => { const parent = processes.get(one.parent); return parent && parent.started <= one.started ? parent : undefined; };

const big = { maxBuffer: 32 * 1024 * 1024, windowsHide: true };
const powershell = (exec, script, options) => exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { ...big, ...options });

/** One question to the system: who listens on which port, and every process with its parent, start time, command line
 *  and program. netstat, not Get-NetTCPConnection, which takes a second to load; its state words are translated, so a
 *  listener is known by its empty far end. */
export async function snapshot({ platform = process.platform, timeout = 60_000, exec = run } = {}) {
  const listeners = new Map();
  const listens = (port, pid) => { if (!listeners.has(port)) listeners.set(port, pid); };
  if (platform === "win32") {
    const script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8;$all=@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,CommandLine,ExecutablePath -ErrorAction Stop|ForEach-Object{@{pid=$_.ProcessId;parent=$_.ParentProcessId;"
      + "started=$(if($_.CreationDate){([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()}else{0});command=[string]$_.CommandLine;exe=[string]$_.ExecutablePath}});"
      + "@{net=[string]((netstat.exe -ano) -join \"`n\");processes=$all}|ConvertTo-Json -Compress -Depth 3;exit 0";
    const found = JSON.parse((await powershell(exec, script, { timeout })).stdout);
    for (const line of found.net.split("\n")) {
      const one = /^\s*TCP\s+\S+:(\d+)\s+(?:0\.0\.0\.0|\[::\]):0\s.*?(\d+)\s*$/.exec(line);
      if (one) listens(one[1], Number(one[2]));
    }
    return { listeners, processes: new Map(found.processes.map((one) => [one.pid, one])) };
  }
  const env = { ...process.env, LC_ALL: "C" };
  const table = (await exec("ps", ["-A", "-ww", "-o", "pid=,ppid=,lstart=,command="], { ...big, timeout, env })).stdout;
  const processes = new Map();
  for (const line of table.split("\n")) {
    const found = /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/.exec(line);
    if (found) processes.set(Number(found[1]), { pid: Number(found[1]), parent: Number(found[2]), started: Date.parse(found[3]), command: found[4] });
  }
  /* lsof fails when nothing listens. */
  const net = await exec("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"], { ...big, timeout }).then((done) => done.stdout, () => "");
  let pid;
  for (const line of net.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n")) listens(line.slice(line.lastIndexOf(":") + 1), pid);
  }
  return { listeners, processes };
}

const view = (taken, port) => ({ listener: taken.listeners.get(String(port)), processes: taken.processes });
/** The process listening on `port` (or none) and every process, asked now. */
export const lookUp = async (port, platform = process.platform) => view(await snapshot({ platform }), port);
/** The same, asked once and reused for every port: quitting looks at all its engines with one question. */
export function lookOnce(options) {
  let taken;
  return async (port) => view(await (taken ??= snapshot(options)), port);
}

/** How long quitting waits for the system's answers: a hanging WMI leaves the engine written down for the next start. */
export const QUIT_LOOK_MS = 8_000;
export const QUIT_STOP_MS = 7_000;

/** Stops a process just proven (`{pid, started, command}`): checked again right before the kill, then asked to end and,
 *  when it has not a second later, ended. True when it is gone; false when that could not be shown. On Windows an ended
 *  process is waited for up to 3 s (one holding many GB takes seconds to exit), returning as soon as it is gone.
 *  On a loaded computer every question to the system takes seconds, so Windows asks only one. */
export async function stopProven(proven, { platform = process.platform, timeout = QUIT_STOP_MS, exec = run } = {}) {
  if (platform === "win32") {
    const script = "function Get-All{@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,CommandLine -ErrorAction Stop)};"
      /* Not taskkill: it takes two seconds a call. The tree: children that started after their parent. */
      + "function End-Tree($all){$tree=@($all|Where-Object{$_.ProcessId -eq [int]$env:CF_PID});"
      + "for($i=0;$i -lt $tree.Count;$i++){$up=$tree[$i];$tree+=@($all|Where-Object{$_.ParentProcessId -eq $up.ProcessId -and $_.ProcessId -ne $up.ProcessId -and $_.CreationDate -ge $up.CreationDate})};"
      + "$tree|ForEach-Object{Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue}};"
      /* The open handle is taken before the question: while it is held, Windows gives the id to no other process. */
      + "try{$h=Get-Process -Id $env:CF_PID -ErrorAction SilentlyContinue;$held=$h -and $h.Handle;$all=Get-All;"
      + "$p=$all|Where-Object{$_.ProcessId -eq [int]$env:CF_PID};"
      + "if(-not($p -and ([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds() -eq [long]$env:CF_STARTED -and [string]$p.CommandLine -ceq $env:CF_COMMAND)){'gone'}"
      + "elseif(-not $held){'unknown'}else{"
      /* A program with a window is asked to close first; a console one has none and can only be ended. */
      + "if($h.CloseMainWindow()){if(-not $h.WaitForExit(1000)){$all=Get-All}};"
      + "if(-not $h.HasExited){End-Tree $all;$null=$h.WaitForExit(3000)};"
      + "if($h.HasExited){'gone'}else{'alive'}}}catch{'unknown'}";
    const env = { ...process.env, CF_PID: String(proven.pid), CF_STARTED: String(proven.started), CF_COMMAND: proven.command };
    return powershell(exec, script, { timeout, env }).then((done) => done.stdout.trim().endsWith("gone"), () => false);
  }
  const same = async () => { const one = (await snapshot({ platform, timeout, exec })).processes.get(proven.pid); return one?.started === proven.started && one.command === proven.command; };
  try {
    for (const signal of ["SIGTERM", "SIGKILL"]) {
      if (!await same()) return true;
      process.kill(proven.pid, signal);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    return !await same();
  } catch { return false; }
}

const save = (home, all, port, entries) => {
  mkdirSync(home, { recursive: true });
  writeFileSync(file(home), JSON.stringify({ ...all, [port]: entries.slice(-KEPT) }, null, 2));
};

/** An origin for every port something is written down for. */
export const recordedOrigins = (home) => Object.keys(read(home)).map((port) => `http://127.0.0.1:${port}`);

/** For an engine an earlier version started (nothing written down): the process listening for `origin`, or one above
 *  it, whose program or script lies in `folder`. The outermost such one. */
export async function engineFromFolder(origin, folder, look = lookUp) {
  const { listener, processes } = await look(portOf(origin));
  const low = (file) => (process.platform === "win32" ? path.normalize(file).toLowerCase() : path.normalize(file));
  const inside = low(path.resolve(folder)) + path.sep;
  const runs = (one) => (one.command.match(/"[^"]*"|\S+/g) ?? []).map((word) => word.replaceAll('"', ""))
    .some((word, at) => (at === 0 || /\.py$/i.test(word)) && low(word).startsWith(inside));
  let found;
  for (let one = processes.get(listener), seen = new Set(); one && !seen.has(one.pid); one = parentOf(processes, one)) {
    seen.add(one.pid);
    if (runs(one)) found = one.pid;
  }
  return found;
}

/** Says whether the home has anything written down for `origin` (an engine started by an earlier version has not). */
export const hasRecord = (home, origin) => !!read(home)[portOf(origin)]?.length;

/** Right before a start: `has` are words the command line of the started process will carry. */
export function noteLaunch(home, origin, has, at = Date.now()) {
  const port = portOf(origin), all = read(home);
  save(home, all, port, [...(all[port] ?? []), { at, has }]);
}

/** Writes down the process just started for `origin`, in place of its launch note. False when it is already gone. */
export async function writeDownEngine(home, origin, pid, look = lookUp) {
  const port = portOf(origin), found = (await look(port)).processes.get(pid);
  if (!found?.started || !found.command) return false;
  const all = read(home), entry = { pid, started: found.started, command: found.command };
  save(home, all, port, [...(all[port] ?? []).filter((one) => !one.has && one.pid !== pid), entry]);
  return true;
}

/** What tells one process from a later one with the same id: its start time and command line. */
export async function identify(pid, look = lookUp) {
  const found = (await look("0")).processes.get(pid);
  return found ? `${found.started} ${found.command}` : undefined;
}

const matches = (entry, one) => (entry.has
  ? one.started >= entry.at - 2000 && one.started <= entry.at + LAUNCH_MS && entry.has.every((words) => one.command.includes(words))
  : entry.pid === one.pid && entry.started === one.started && entry.command === one.command);

/** The id of the process this app started for `origin`, when it still runs and what listens there is it or runs
 *  under it (nothing listening: it is still loading). Otherwise undefined: not proven to be ours. */
export async function ownedEngine(home, origin, look = lookUp) {
  const port = portOf(origin), written = read(home)[port];
  if (!written?.length) return undefined;
  const { listener, processes } = await look(port);
  const ours = (one) => !!one && written.some((entry) => matches(entry, one));
  if (listener === undefined) {
    const running = [...processes.values()].filter(ours);
    /* The outermost one: stopping it takes what it runs along. */
    return running.findLast((one) => !ours(processes.get(one.parent)))?.pid;
  }
  const seen = new Set();
  for (let one = processes.get(listener); one && !seen.has(one.pid);) {
    if (ours(one)) return one.pid;
    seen.add(one.pid);
    one = parentOf(processes, one);
  }
  return undefined;
}

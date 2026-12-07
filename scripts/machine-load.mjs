/* Is the worker working on something? The supervisor's sign of life for a running job (supervisor-machine.mjs,
   "work" events), next to the worker's log growing.

   Why (2026-12-06): a native 2K H3 render stopped at its first step right after the NVIDIA driver logged a GPU fault
   (System log, nvlddmkm event 153). The job stayed "running" for 36 minutes with the card at 0 % and 25 W, the worker
   process near idle (0.2 of one core), its log silent, and it ignored cancel; ComfyUI still answered, so nothing
   restarted it. This PC has the Windows GPU watchdog off (TdrLevel 0), so the driver never recovers it either.

   What counts, on Windows: the worker itself (the process listening on its port) and every program it started
   (ffmpeg for an export): their graphics use from Windows' own per-process counters ("GPU Engine", CUDA shows as 3D)
   and their processor time. The whole card does not count: it also draws the screen, so a person watching a video
   made a hung worker look busy (seen in the live check, 26-43 % with no job). Busy: above GPU_BUSY_PERCENT, or more
   than CPU_BUSY_CORES cores. Elsewhere (no such counters): the whole machine, nvidia-smi and all processors.
   Unknown (nothing readable) is never idle: the caller does nothing on unknown. */
import {execFile} from "node:child_process";
import os from "node:os";

export const GPU_BUSY_PERCENT = 5;
export const CPU_BUSY_CORES = 0.5;
export const CPU_BUSY_SHARE = 0.2;

/** The worker and its programs, as {gpu: percent summed over their engines, cpu: processor seconds so far}. */
export const WORKER_SCRIPT = port => `$ErrorActionPreference='SilentlyContinue';$c=Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen|Select-Object -First 1;`
  + `if(-not $c){exit 0};$all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId;$ids=@([int]$c.OwningProcess);$i=0;`
  + `while($i -lt $ids.Count){$ids+=@($all|Where-Object{$_.ParentProcessId -eq $ids[$i]}|ForEach-Object{[int]$_.ProcessId});$i++};`
  + `$g=0;foreach($p in $ids){$s=(Get-Counter "\\GPU Engine(pid_$($p)_*)\\Utilization Percentage").CounterSamples;if($s){$g+=($s|Measure-Object CookedValue -Sum).Sum}};`
  + `$cpu=(Get-Process -Id $ids|Measure-Object CPU -Sum).Sum;@{gpu=$g;cpu=$cpu}|ConvertTo-Json -Compress`;

/** The script's answer, or null. */
export function parseWorker(stdout) {
  try { const v = JSON.parse(String(stdout).trim()); return Number.isFinite(v.gpu) && Number.isFinite(v.cpu) ? v : null; } catch { return null; }
}

/** Busy, idle, or null: `before`/`after` worker readings `seconds` apart. */
export function workerBusy(before, after, seconds) {
  if (!after) return null;
  const cores = before && seconds > 0 ? Math.max(0, after.cpu - before.cpu) / seconds : 0;
  return after.gpu > GPU_BUSY_PERCENT || cores > CPU_BUSY_CORES;
}

/** Idle and total processor time of all cores, for cpuShare (the whole-machine fallback). */
export function cpuTimes(cpus = os.cpus()) {
  let idle = 0, total = 0;
  for (const {times} of cpus) { idle += times.idle; total += times.user + times.nice + times.sys + times.irq + times.idle; }
  return {idle, total};
}

/** The share of all processors that was busy between two cpuTimes readings (0..1). */
export function cpuShare(before, after) {
  const total = after.total - before.total;
  return total > 0 ? Math.max(0, Math.min(1, 1 - (after.idle - before.idle) / total)) : 0;
}

/** nvidia-smi's "utilization.gpu,utilization.encoder,utilization.decoder" lines, one per card; null when unreadable. */
export function parseGpu(stdout) {
  const cards = String(stdout).trim().split(/\r?\n/).filter(Boolean).map(line => line.split(",").map(v => Number(v.trim())));
  return cards.length && cards.every(c => c.length === 3 && c.every(Number.isFinite)) ? cards : null;
}

/** Whole machine: busy, idle, or null when the cards cannot be read. */
export function busyFrom(cards, cpu) {
  if (!cards) return null;
  return cpu > CPU_BUSY_SHARE || cards.some(card => card.some(percent => percent > GPU_BUSY_PERCENT));
}

const quiet = {windowsHide: true, timeout: 30_000};
const readWorker = port => new Promise(resolve => execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WORKER_SCRIPT(port)], quiet,
  (error, stdout) => resolve(error ? null : parseWorker(stdout))));
const readGpu = () => new Promise(resolve => execFile("nvidia-smi",
  ["--query-gpu=utilization.gpu,utilization.encoder,utilization.decoder", "--format=csv,noheader,nounits"], quiet, (error, stdout) => resolve(error ? null : parseGpu(stdout))));

/** A sampler for the worker at `comfy` (its address): each call says whether it worked since the previous call. */
export function machineLoad(comfy, deps = {}) {
  const port = (() => { try { const url = new URL(comfy); return url.port || (url.protocol === "https:" ? "443" : "80"); } catch { return ""; } })();
  const windows = deps.windows ?? process.platform === "win32", worker = deps.worker ?? readWorker, now = deps.now ?? Date.now;
  const times = deps.times ?? cpuTimes, gpu = deps.gpu ?? readGpu;
  let last = null, lastAt = now(), lastTimes = times();
  return async () => {
    if (windows && port) {
      const reading = await worker(port), at = now(), busy = workerBusy(last, reading, (at - lastAt) / 1000);
      last = reading; lastAt = at;
      if (busy !== null) return busy;
    }
    const cards = await gpu(), current = times(), share = cpuShare(lastTimes, current);
    lastTimes = current;
    return busyFrom(cards, share);
  };
}

import {execFile} from "node:child_process";
import os from "node:os";

/** A program listening for connections on this computer. */
export type Listener = {port: number; pid?: number; program?: string; user?: string};

const run = (command: string, args: string[]) => new Promise<string>(resolve =>
  execFile(command, args, {timeout: 5000, windowsHide: true, maxBuffer: 4 * 2 ** 20}, (error, stdout) => resolve(error ? "" : String(stdout))));

/** Ports where a ComfyUI of this person may answer: listeners reachable at 127.0.0.1 that run as this computer's
    signed-in user and are Python or ComfyUI. Another user's program (or anything else) on a port is never offered,
    so nothing can pose as ComfyUI to receive prompts and pictures (security review 2026-12-10). Empty when the
    system lists cannot be read; the usual ComfyUI addresses stay the fallback. */
export async function listeningPorts(platform = process.platform): Promise<number[]> {
  const me = os.userInfo().username.toLowerCase();
  if (platform === "win32") {
    const listeners = parseListeners(await run("netstat", ["-ano", "-p", "tcp"]), platform);
    // Owner by Windows session: another signed-in user or a background service runs in another session. tasklist
    // filtered by user name took 32 s and the verbose list 47 s (2026-12-10); the plain list takes under a second.
    const processes = parseTasklist(await run("tasklist", ["/fo", "csv", "/nh"]));
    const session = processes.get(process.pid)?.session;
    return comfyLike(listeners.map(listener => {
      const owner = processes.get(listener.pid ?? -1);
      return {...listener, program: owner?.program, user: session !== undefined && owner?.session === session ? me : undefined};
    }), me);
  }
  // lsof and ss show the program only for this user's own processes.
  const listeners = platform === "darwin" ? parseListeners(await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"]), platform)
    : parseListeners(await run("ss", ["-ltnpH"]), platform).map(listener => ({...listener, user: listener.program ? me : undefined}));
  return comfyLike(listeners, me);
}

/** This user's Python or ComfyUI listeners, one port each, ascending. */
export function comfyLike(listeners: Listener[], me: string): number[] {
  return [...new Set(listeners.filter(listener => listener.user?.toLowerCase() === me && /python|comfy/i.test(listener.program ?? "")).map(listener => listener.port))].sort((a, b) => a - b);
}

/** Every listener in one of those lists that is reachable at 127.0.0.1 (bound to loopback or to every address). */
export function parseListeners(output: string, platform = process.platform): Listener[] {
  const found: Listener[] = [];
  for (const line of output.split(/\r?\n/)) {
    if (platform === "win32" && !/\bLISTENING\b/.test(line)) continue;
    if (platform === "darwin" && !/\(LISTEN\)/.test(line)) continue;
    // Windows "TCP 127.0.0.1:8188 0.0.0.0:0 LISTENING 222"; lsof "python3 9 me ... TCP 127.0.0.1:8188 (LISTEN)";
    // ss "LISTEN 0 4096 127.0.0.1:8188 0.0.0.0:* users:(("python3",pid=9,fd=5))".
    const fields = line.trim().split(/\s+/);
    const local = platform === "win32" ? fields[1] : platform === "darwin" ? fields[fields.length - 2] : fields[3];
    const match = local?.match(/^(127\.0\.0\.1|0\.0\.0\.0|\*|\[::\]|\[::1\]|::|::1):(\d+)$/);
    if (!match) continue;
    const port = Number(match[2]);
    if (port < 1024 || port > 65535) continue;
    if (platform === "win32") found.push({port, pid: Number(fields[4])});
    else if (platform === "darwin") found.push({port, pid: Number(fields[1]), program: fields[0], user: fields[2]});
    else {
      const owner = line.match(/users:\(\("([^"]+)",pid=(\d+)/);
      found.push({port, ...(owner ? {program: owner[1], pid: Number(owner[2])} : {})});
    }
  }
  return found;
}

/** tasklist /fo csv: "python.exe","222","Console","1","1,234 K" -> pid -> program and session number. */
export function parseTasklist(output: string): Map<number, {program: string; session: string}> {
  const programs = new Map<number, {program: string; session: string}>();
  for (const line of output.split(/\r?\n/)) {
    const cells = [...line.matchAll(/"([^"]*)"/g)].map(match => match[1]);
    if (cells.length >= 4 && /^\d+$/.test(cells[1])) programs.set(Number(cells[1]), {program: cells[0], session: cells[3]});
  }
  return programs;
}

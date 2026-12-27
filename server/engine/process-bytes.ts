// How many bytes a program has written so far: what uv itself never says, and the only number that is this install's
// own (a drive's free space also moves with every other program). One helper process that only asks, every 3 s.
import {spawn} from "node:child_process";
import {readFile} from "node:fs/promises";

export function watchWritten(pid: number, onBytes: (bytes: number) => void, platform: NodeJS.Platform = process.platform): () => void {
  if (platform === "win32") {
    const script = `while($p = Get-CimInstance Win32_Process -Filter 'ProcessId=${Math.trunc(pid)}' -Property WriteTransferCount){ $p.WriteTransferCount; Start-Sleep 3 }`;
    const child = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {windowsHide: true, stdio: ["ignore", "pipe", "ignore"]});
    child.on("error", () => {});
    (child.stdout as NodeJS.ReadableStream | null)?.on("data", (chunk: Buffer) => { for (const line of String(chunk).split(/\r?\n/)) if (/^\d+$/.test(line.trim())) onBytes(Number(line)); });
    return () => { child.kill(); };
  }
  const timer = setInterval(() => void readFile(`/proc/${Math.trunc(pid)}/io`, "utf8").then(text => {
    const found = /^write_bytes: (\d+)/m.exec(text);
    if (found) onBytes(Number(found[1]));
  }, () => {}), 3000);
  timer.unref();
  return () => clearInterval(timer);
}

/** Bytes read and written and processor time used (100 ns units) of a running program: its signs of life while it
 *  says nothing. Loading a model from a slow drive reads for minutes without a line of output. */
export function watchActivity(pid: number, onActivity: (io: number, cpu: number) => void, platform: NodeJS.Platform = process.platform): () => void {
  if (platform === "win32") {
    const script = `while($p = Get-CimInstance Win32_Process -Filter 'ProcessId=${Math.trunc(pid)}'){ "$($p.ReadTransferCount + $p.WriteTransferCount) $($p.UserModeTime + $p.KernelModeTime)"; Start-Sleep 3 }`;
    const child = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {windowsHide: true});
    child.on("error", () => {});
    (child.stdout as NodeJS.ReadableStream | null)?.on("data", (chunk: Buffer) => { for (const line of String(chunk).split(/\r?\n/)) { const found = /^(\d+) (\d+)$/.exec(line.trim()); if (found) onActivity(Number(found[1]), Number(found[2])); } });
    return () => { child.kill(); };
  }
  const timer = setInterval(() => void readFile(`/proc/${Math.trunc(pid)}/io`, "utf8").then(text => {
    onActivity([...text.matchAll(/^(?:read|write)_bytes: (\d+)/gm)].reduce((sum, found) => sum + Number(found[1]), 0), 0);
  }, () => {}), 3000);
  timer.unref();
  return () => clearInterval(timer);
}

/* Diagnostic bundle (masterplan phase 4): one zip a person can attach to a bug report. It holds the app version,
   system facts, the hardware scan, the engine state, the tail of each log, the workers (no keys) and the install
   job. Every text file is cleaned of secrets first (redact below) and the home folder is shown as "~".
   The zip is written here (stored or deflated entries, no extra dependency). The same guards serve the
   Developer Mode log view (listLogs / readLog below). */
import {crc32, deflateRawSync} from "node:zlib";
import {readdir, readFile, stat, open} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {FastifyInstance, FastifyRequest} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError, member} from "./auth";
import type {ServerConfig} from "./config";
import {engineRoot, logsDir} from "./paths";
import {scanHardware} from "./engine/hardware";
import {installJob} from "./model-install";

export const LOG_TAIL_BYTES = 2 * 1024 * 1024;
const SECRET_KEY = /(token|key|secret|password|passwd|authorization|cookie|credential)/i;
const LOOPBACK_IPS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Pure: removes anything that looks like a secret from text and shows the home folder as "~". */
export function redact(text: string, home: string = os.homedir()): string {
  let out = text;
  if (home && home.length > 2) {
    for (const variant of new Set([home, home.replace(/\\/g, "/"), home.replace(/\\/g, "\\\\")])) out = out.replace(new RegExp(escapeRe(variant), "gi"), "~");
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [removed]");
  out = out.replace(/\bhf_[A-Za-z0-9]{8,}/g, "[removed]");
  out = out.replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[removed]");
  /* JSON: "someKey": "value" where the key name looks secret. */
  out = out.replace(/("[^"\n]*"\s*:\s*)"(?:[^"\\\n]|\\.)*"/g, (all, head: string) => SECRET_KEY.test(head) ? `${head}"[removed]"` : all);
  /* key=value or key: value on one line, for secret-looking key names. */
  out = out.replace(/\b([A-Za-z0-9_.-]*(?:token|key|secret|password|passwd|authorization|cookie|credential)[A-Za-z0-9_.-]*)(\s*[=:]\s*)(?!\[removed\])("[^"\n]*"|'[^'\n]*'|[^\s,;&"']+)/gi, (_all, name: string, sep: string) => `${name}${sep}[removed]`);
  /* A long base64 or hex run after "=" */
  out = out.replace(/(=\s*)[A-Za-z0-9+/_-]{32,}={0,2}/g, "$1[removed]");
  return out;
}

export type ZipEntry = {name: string; data: Buffer};

/** Pure: a zip file from named buffers. */
export function buildZip(entries: ZipEntry[], now = new Date()): Buffer {
  const date = ((Math.max(now.getFullYear(), 1980) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const parts: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const {name, data} of entries) {
    const nameBytes = Buffer.from(name, "utf8"), packed = deflateRawSync(data), useDeflate = packed.length < data.length, body = useDeflate ? packed : data;
    const crc = crc32(data), method = useDeflate ? 8 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10); local.writeUInt16LE(date, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    parts.push(local, nameBytes, body);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(20, 6); head.writeUInt16LE(0x0800, 8); head.writeUInt16LE(method, 10);
    head.writeUInt16LE(time, 12); head.writeUInt16LE(date, 14); head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(body.length, 20); head.writeUInt32LE(data.length, 24); head.writeUInt16LE(nameBytes.length, 28); head.writeUInt32LE(offset, 42);
    central.push(head, nameBytes);
    offset += local.length + nameBytes.length + body.length;
  }
  const centralBytes = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBytes.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, centralBytes, end]);
}

/** The last `max` bytes of a file as text (cut at a line start when the file is longer). */
export async function tailOf(file: string, max = LOG_TAIL_BYTES): Promise<string> {
  const size = (await stat(file)).size;
  const handle = await open(file, "r");
  try {
    const length = Math.min(size, max), buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    const text = buffer.toString("utf8");
    return size > max ? text.slice(text.indexOf("\n") + 1) : text;
  } finally { await handle.close(); }
}

const json = (value: unknown) => JSON.stringify(value, null, 2);
async function readJsonText(file: string): Promise<string | null> { try { return await readFile(file, "utf8"); } catch { return null; } }

/** Everything the bundle holds, as named text files, already cleaned. */
export async function diagnosticFiles(pool: Pick<Pool, "query"> | null, home: string = os.homedir()): Promise<ZipEntry[]> {
  const files: Array<[string, string]> = [];
  let version = "unknown";
  try { version = (JSON.parse(await readFile(path.resolve("package.json"), "utf8")) as {version?: string}).version ?? version; } catch { /* run from another folder */ }
  files.push(["app.json", json({version, generatedAt: new Date().toISOString()})]);
  files.push(["system.json", json({platform: process.platform, release: os.release(), arch: process.arch, node: process.version, cpus: os.cpus().length, totalRamGb: Math.round(os.totalmem() / 2 ** 30), freeRamGb: Math.round(os.freemem() / 2 ** 30)})]);
  try { files.push(["hardware.json", json(await scanHardware())]); } catch (error) { files.push(["hardware.json", json({error: error instanceof Error ? error.message : String(error)})]); }
  const engine = await readJsonText(path.join(engineRoot(), "engine.json"));
  files.push(["engine.json", engine ?? json({note: "No engine state saved."})]);
  files.push(["install-job.json", json(installJob() ?? {state: "idle"})]);
  if (pool) {
    try {
      const rows = (await pool.query("SELECT name,origin,kind,enabled,inventory FROM workers ORDER BY name")).rows as Array<{name: string; origin: string; kind: string; enabled: boolean; inventory: {online?: boolean} | null}>;
      files.push(["workers.json", json(rows.map(row => ({name: row.name, origin: row.origin, kind: row.kind, enabled: row.enabled, online: row.inventory?.online === true})))]);
    } catch (error) { files.push(["workers.json", json({error: error instanceof Error ? error.message : String(error)})]); }
  }
  try {
    for (const name of (await readdir(logsDir())).sort()) {
      const file = path.join(logsDir(), name);
      if (!(await stat(file)).isFile()) continue;
      files.push([`logs/${name}`, await tailOf(file)]);
    }
  } catch { /* no logs yet */ }
  return files.map(([name, text]) => ({name, data: Buffer.from(redact(text, home), "utf8")}));
}

export async function diagnosticZip(pool: Pick<Pool, "query"> | null, home?: string): Promise<Buffer> {
  return buildZip(await diagnosticFiles(pool, home));
}

/* Live log view (Developer Mode, Settings > Workers > Logs). The files in logsDir(): app.log (the desktop shell
   writes the start script's and the server's output there, desktop/main.mjs), comfy-<port>.log (an engine the
   app started, server/comfy-install.ts) and engine-install.log (server/engine/routes.ts). */
export const LOG_LINES_DEFAULT = 400;
export const LOG_LINES_MAX = 2000;
const LOG_VIEW_BYTES = 1024 * 1024;
const LOG_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

export type LogFile = {name: string; size: number; changedAt: string};

/** Pure: how many lines were asked for, within 1..LOG_LINES_MAX; anything unreadable is the default. */
export function logLineCount(value: unknown): number {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isInteger(n) && n > 0 ? Math.min(n, LOG_LINES_MAX) : LOG_LINES_DEFAULT;
}

/** Pure: the last `count` lines of a text (a trailing newline does not count as an empty last line). */
export function lastLines(text: string, count: number): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines.slice(-count);
}

/** The log files, most recently changed first. */
export async function listLogs(): Promise<LogFile[]> {
  let names: string[];
  try { names = await readdir(logsDir()); } catch { return []; }
  const files: LogFile[] = [];
  for (const name of names) {
    if (!LOG_NAME.test(name)) continue;
    try {
      const info = await stat(path.join(logsDir(), name));
      if (info.isFile()) files.push({name, size: info.size, changedAt: info.mtime.toISOString()});
    } catch { /* removed meanwhile */ }
  }
  return files.sort((a, b) => b.changedAt.localeCompare(a.changedAt) || a.name.localeCompare(b.name));
}

/** The last lines of one log, cleaned of secrets; null when there is no such log. */
export async function readLog(name: string, count: number, home: string = os.homedir()): Promise<(LogFile & {lines: string[]}) | null> {
  const file = (await listLogs()).find(entry => entry.name === name);
  if (!file) return null;
  const text = await tailOf(path.join(logsDir(), name), LOG_VIEW_BYTES);
  return {...file, lines: lastLines(redact(text, home), count)};
}

/** Admin only, and only in the app on the person's own computer. */
export async function diagnosticsRoutes(app: FastifyInstance, pool: Pool, config: ServerConfig) {
  const params = z.object({workspaceId: z.uuid()});
  async function ownComputerAdmin(request: FastifyRequest, refusal: string): Promise<void> {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId, "admin");
    if (!config.localSingleUser || !LOOPBACK_IPS.has(request.ip)) throw new HttpError(403, refusal);
  }
  app.get("/api/v1/workspaces/:workspaceId/diagnostics.zip", async (request: FastifyRequest, reply) => {
    await ownComputerAdmin(request, "The support report is only saved in the app on your own computer.");
    const stamp = new Date().toISOString().slice(0, 10);
    reply.header("Content-Type", "application/zip").header("Content-Disposition", `attachment; filename="creativefield-report-${stamp}.zip"`).header("Cache-Control", "no-store");
    return reply.send(await diagnosticZip(pool));
  });
  const logRefusal = "Logs can only be read in the app on your own computer.";
  app.get("/api/v1/workspaces/:workspaceId/logs", async (request: FastifyRequest, reply) => {
    await ownComputerAdmin(request, logRefusal);
    reply.header("Cache-Control", "no-store");
    return {files: await listLogs()};
  });
  app.get("/api/v1/workspaces/:workspaceId/logs/:name", async (request: FastifyRequest, reply) => {
    await ownComputerAdmin(request, logRefusal);
    const name = String((request.params as {name?: unknown}).name ?? "");
    const log = LOG_NAME.test(name) ? await readLog(name, logLineCount((request.query as {lines?: unknown} | undefined)?.lines)) : null;
    if (!log) throw new HttpError(404, "That log is not there any more.");
    reply.header("Cache-Control", "no-store");
    return log;
  });
}

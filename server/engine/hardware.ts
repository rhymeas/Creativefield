// What this computer can run (,): graphics card, memory and drives, the tier that follows
// from them (engine/model-catalog.json) and the starter packs that fit, with their download size.
// The scan only reads; it starts nothing and sends nothing anywhere.
import {execFile} from "node:child_process";
import {existsSync} from "node:fs";
import {lstat, readdir, statfs} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {promisify} from "node:util";
import type {CapabilityBundle} from "../../src/capabilities/types";
import type {ModelCatalog} from "./manifest";

const run = promisify(execFile);
const GB = 1024 ** 3;
/** CUDA 13 wheels in engine/engine-manifest.json need this driver or newer. */
export const MIN_NVIDIA_DRIVER = 580;

export type Gpu = {vendor: "nvidia" | "apple" | "other"; name: string; vramGb: number; driver?: string};
export type Drive = {path: string; freeGb: number; totalGb: number; /** Slow for programs: a spinning disk, or no file links (exFAT, FAT32) so packages are written twice. */ slow?: boolean};

/** The drive to suggest: a fast one with enough room for a starter set before a slow one with more. */
export const ROOMY_GB = 60;
export const byRoom = (a: Drive, b: Drive) => Number(!b.slow && b.freeGb >= ROOMY_GB) - Number(!a.slow && a.freeGb >= ROOMY_GB) || b.freeGb - a.freeGb;

/** The letters slow for programs (Windows): spinning disks and drives without file links. */
async function slowLetters(): Promise<Set<string>> {
  try {
    const script = "$hdd = @(Get-PhysicalDisk | Where-Object MediaType -eq 'HDD' | ForEach-Object DeviceId); Get-Partition | Where-Object { $_.DriveLetter -and $hdd -contains \"$($_.DiskNumber)\" } | ForEach-Object { $_.DriveLetter }; Get-CimInstance Win32_LogicalDisk | Where-Object { $_.FileSystem -in 'exFAT','FAT32','FAT' } | ForEach-Object { $_.DeviceID.TrimEnd(':') }";
    const {stdout} = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {timeout: 10_000, windowsHide: true});
    return new Set(stdout.split(/\r?\n/).map(line => line.trim().toUpperCase()).filter(line => /^[A-Z]$/.test(line)));
  } catch { return new Set(); }
}
export type Hardware = {platform: NodeJS.Platform; arch: string; cpu: string; ramGb: number; gpus: Gpu[]; drives: Drive[]};
export type Tier = ModelCatalog["tiers"][number]["id"];
export type PackOffer = {id: string; title: string; summary: string; workflows: string[]; bytes: number};
export type Recommendation = {tier: Tier; hint: string; packs: PackOffer[]; driverTooOld: boolean; bestDrive: Drive | null};

const round = (value: number) => Math.round(value * 10) / 10;

/** nvidia-smi CSV lines: "NVIDIA GeForce RTX 4090, 24564, 581.57". */
export function parseNvidiaSmi(text: string): Gpu[] {
  return text.split(/\r?\n/).map(line => line.split(",").map(part => part.trim())).filter(parts => parts.length >= 3 && parts[0])
    .map(([name, memory, driver]) => ({vendor: "nvidia" as const, name, vramGb: round(Number(memory) / 1024), driver}))
    .filter(gpu => Number.isFinite(gpu.vramGb));
}

async function nvidiaGpus(): Promise<Gpu[]> {
  try {
    const {stdout} = await run("nvidia-smi", ["--query-gpu=name,memory.total,driver_version", "--format=csv,noheader,nounits"], {timeout: 8000, windowsHide: true});
    return parseNvidiaSmi(stdout);
  } catch { return []; }
}

async function drive(target: string): Promise<Drive | null> {
  try {
    const info = await statfs(target);
    return {path: target, freeGb: round((info.bavail * info.bsize) / GB), totalGb: round((info.blocks * info.bsize) / GB)};
  } catch { return null; }
}

/** Local fixed disks only (Windows drive type 3): network, cloud and virtual drives often report made-up
 *  free space and are no place for 50 GB of models. Falls back to every letter when the query fails. */
async function localDiskRoots(): Promise<string[]> {
  try {
    const {stdout} = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { $_.DeviceID }"], {timeout: 10_000, windowsHide: true});
    const roots = stdout.split(/\r?\n/).map(line => line.trim()).filter(line => /^[A-Z]:$/.test(line)).map(letter => `${letter}\\`);
    if (roots.length) return roots;
  } catch { /* below */ }
  return "CDEFGHIJKLMNOPQRSTUVWXYZ".split("").map(letter => `${letter}:\\`).filter(root => existsSync(root));
}

async function drives(platform: NodeJS.Platform): Promise<Drive[]> {
  const slow = platform === "win32" ? await slowLetters() : new Set<string>();
  const places = platform === "win32" ? await localDiskRoots() : [...new Set([os.homedir(), "/"])];
  return (await Promise.all(places.map(drive))).filter((found): found is Drive => !!found && found.totalGb > 1)
    .map(found => slow.has(found.path[0]?.toUpperCase() ?? "") && /^[A-Za-z]:/.test(found.path) ? {...found, slow: true} : found);
}

export async function scanHardware(): Promise<Hardware> {
  const platform = process.platform, arch = process.arch, ramGb = round(os.totalmem() / GB);
  const gpus = platform === "darwin" && arch === "arm64" ? [{vendor: "apple" as const, name: "Apple Silicon", vramGb: ramGb}] : await nvidiaGpus();
  return {platform, arch, cpu: os.cpus()[0]?.model?.trim() ?? arch, ramGb, gpus, drives: await drives(platform)};
}

const DEFAULT_HARDWARE_CACHE_MS = 300_000;
let hardwareCache: {value: Hardware; at: number} | undefined;
let hardwareInflight: Promise<Hardware> | undefined;

export function scanHardwareCached(options?: {maxAgeMs?: number; force?: boolean}): Promise<Hardware> {
  const maxAgeMs = options?.maxAgeMs ?? DEFAULT_HARDWARE_CACHE_MS;
  const force = options?.force === true;
  if (!force && hardwareCache && Date.now() - hardwareCache.at < maxAgeMs) return Promise.resolve(hardwareCache.value);
  if (!force && hardwareInflight) return hardwareInflight;
  const pending = scanHardware().then(
    value => {
      if (hardwareInflight === pending) hardwareCache = {value, at: Date.now()};
      return value;
    },
    error => { throw error; },
  ).finally(() => {
    if (hardwareInflight === pending) hardwareInflight = undefined;
  });
  hardwareInflight = pending;
  return pending;
}

export function clearHardwareCache(): void {
  hardwareCache = undefined;
  hardwareInflight = undefined;
}

/** Systems report a little less than the printed size (64 GB RAM shows as 63.9, a 16 GB card as 15.99). */
const SLACK = 0.95;

/** The highest tier whose memory floors this computer meets; C (cloud) when none. */
export function pickTier(hardware: Pick<Hardware, "ramGb" | "gpus">, catalog: ModelCatalog): Tier {
  const best = [...hardware.gpus].sort((a, b) => b.vramGb - a.vramGb)[0];
  for (const tier of catalog.tiers) {
    if (tier.id === "C") break;
    if (!best || best.vendor === "other") break;
    const fits = best.vendor === "apple" ? hardware.ramGb >= tier.minUnifiedGb * SLACK
      : best.vramGb >= tier.minVramGb * SLACK && hardware.ramGb >= tier.minRamGb * SLACK;
    if (fits) return tier.id;
  }
  return "C";
}

/** Download size of each workflow from its local route's model needs, counted once per pack. */
export function packBytes(workflows: string[], bundles: CapabilityBundle[], sizes: Record<string, {bytes: number}>) {
  const names = new Set<string>();
  for (const id of workflows) {
    const bundle = bundles.find(found => found.manifest.id === id || found.manifest.routes.some(route => route.workflowId === id));
    const route = bundle?.manifest.routes.find(found => found.execution === "local_comfy");
    for (const need of route?.requirements ?? []) if (need.kind === "model") names.add(need.name);
  }
  return [...names].reduce((sum, name) => sum + (sizes[name]?.bytes ?? 0), 0);
}

export function recommend(hardware: Hardware, catalog: ModelCatalog, bundles: CapabilityBundle[], sizes: Record<string, {bytes: number}>): Recommendation {
  const tier = pickTier(hardware, catalog);
  const hint = catalog.tiers.find(found => found.id === tier)?.hint ?? "";
  const packs = tier === "C" ? [] : catalog.packs.flatMap(pack => {
    const workflows = pack.workflows[tier];
    return workflows ? [{id: pack.id, title: pack.title, summary: pack.summary, workflows, bytes: packBytes(workflows, bundles, sizes)}] : [];
  });
  const nvidia = hardware.gpus.find(gpu => gpu.vendor === "nvidia");
  const driverTooOld = !!nvidia?.driver && Number.parseInt(nvidia.driver, 10) < MIN_NVIDIA_DRIVER;
  const bestDrive = [...hardware.drives].sort((a, b) => b.freeGb - a.freeGb)[0] ?? null;
  return {tier, hint, packs, driverTooOld, bestDrive};
}

/** Drives below this much free space after a download are not offered (masterplan: 5 GB buffer). */
export const DISK_BUFFER_GB = 5;
export function fitsOn(target: Drive, bytes: number) {
  return target.freeGb - bytes / GB >= DISK_BUFFER_GB;
}

/** The bytes under a folder; 0 when it is not there. A file linked from two places (uv's cache and the runtime)
 *  counts once. */
export async function bytesIn(folder: string, seen = new Set<string>()): Promise<number> {
  let total = 0;
  for (const entry of await readdir(folder, {withFileTypes: true}).catch(() => [])) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) total += await bytesIn(file, seen);
    else if (entry.isFile()) {
      const info = await lstat(file, {bigint: true}).catch(() => undefined);
      if (!info || info.nlink > 1n && seen.has(`${info.dev}:${info.ino}`)) continue;
      if (info.nlink > 1n) seen.add(`${info.dev}:${info.ino}`);
      total += Number(info.size);
    }
  }
  return total;
}

export const driveOf = (folder: string, list: Drive[]) =>
  [...list].filter(found => path.resolve(folder).toLowerCase().startsWith(found.path.toLowerCase())).sort((a, b) => b.path.length - a.path.length)[0] ?? null;

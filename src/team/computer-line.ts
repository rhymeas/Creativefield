// Plain-language lines about what this computer can run (server/engine/hardware.ts), for the welcome screen
// and the first-start dialog. Exported pieces only; no component.
export type Drive = {path: string; freeGb: number; slow?: boolean};
/** What this computer can run (server/engine/hardware.ts); absent on a shared team server. */
export type Computer = {
  hardware: {ramGb: number; gpus: Array<{name: string; vramGb: number; vendor: string}>};
  recommendation: {tier: string; hint: string; driverTooOld: boolean; packs: Array<{bytes: number}>};
  modelsDrive: Drive | null; otherDrive: Drive | null;
};

const GB = 1024 ** 3;
/** One line: what this computer can make, in plain words. The graphics card and memory figures are left out: a
    newcomer cannot read them (designer and non-technical user lens, 2026-12-10). */
export function computerLine(computer: Computer) {
  return computer.recommendation.hint;
}
/** Reads the summary from the app on this computer; null on a shared server or when the scan fails. */
export async function readComputer(): Promise<Computer | null> {
  try {
    const response = await fetch("/api/v1/computer", {credentials: "same-origin"});
    return response.ok ? await response.json() as Computer : null;
  } catch { return null; }
}

/* The first setup's choice (masterplan step 5.3; server/engine/starter-packs.ts): one sentence about the computer,
   the size of each pack, the drive. Plain words for someone who never heard of a graphics driver. */
type StarterFacts = {gpu: {vendor: string; name: string; vramGb: number} | null; drives: Drive[]};

/** A drive's root folder reads as "drive D"; elsewhere (a Mac's home folder) the folder itself. */
export function driveName(place: string) {
  const letter = /^([A-Za-z]):[\\/]?$/.exec(place.trim());
  return letter ? `drive ${letter[1].toUpperCase()}` : place;
}

/** "We found an NVIDIA RTX 4070 graphics card with 12 GB, and 540 GB free on drive D." */
export function foundLine(starter: StarterFacts, drive?: string | null) {
  if (!starter.gpu) return "";
  const apple = starter.gpu.vendor === "apple";
  const name = apple ? "Apple Silicon chip" : `${starter.gpu.name.replace(/\bGeForce\s+/i, "").replace(/\((R|TM)\)/gi, "").replace(/\s+/g, " ").trim()} graphics card`;
  const article = /^(nvidia|amd|apple|intel|[aeiou])/i.test(name) ? "an" : "a";
  const room = starter.drives.find(found => found.path === drive);
  const free = room ? `, and ${Math.floor(room.freeGb)} GB free ${/^[A-Za-z]:/.test(room.path) ? `on ${driveName(room.path)}` : "on this computer"}` : "";
  return `We found ${article} ${name} with ${Math.round(starter.gpu.vramGb)} GB${free}.`;
}

/** "about 8 GB"; nothing left to download says so. */
export function sizeText(bytes: number) {
  return bytes > 0 ? `about ${Math.max(1, Math.round(bytes / GB))} GB` : "Already on this computer";
}

/** The packs no drive takes, in one sentence with the numbers: what each needs and what the roomiest place has free.
 *  Empty when every pack fits. */
export function shortLine(packs: Array<{title: string; bytes: number}>, drive: Drive | undefined) {
  if (!packs.length || !drive) return "";
  const needs = packs.map((pack, index) => `${pack.title}${index ? "" : " needs"} ${Math.max(1, Math.round(pack.bytes / GB))} GB`);
  const list = needs.length > 1 ? `${needs.slice(0, -1).join(", ")} and ${needs[needs.length - 1]}` : needs[0];
  const where = /^[A-Za-z]:/.test(drive.path) ? driveName(drive.path) : "this computer";
  return `${list}, plus some room to spare; ${Math.floor(drive.freeGb)} GB are free on ${where}.`;
}

/** Said when a download is larger than what stays: a file is made smaller here and the original goes. */
export const staysLine = (bytes: number, stays?: number) => stays && bytes - stays > GB ? `Afterwards ${sizeText(stays)} stay on this computer.` : "";

/** Room for a download with 5 GB to spare (server/engine/hardware.ts fitsOn). */
export const roomFor = (drive: Drive | undefined, bytes: number) => !!drive && drive.freeGb - bytes / GB >= 5;

/** How long a download takes on an ordinary 100 Mbit/s line: "25 minutes", "1.5 hours". */
export function downloadTime(bytes: number) {
  const minutes = bytes * 8 / 100e6 / 60;
  if (minutes < 55) return `${Math.max(5, Math.round(minutes / 5) * 5)} minutes`;
  const hours = Math.round(minutes / 30) / 2;
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
}
/** What a choice means in waiting time: when the first tool works, and when all of it is there. */
export function downloadLine({bytes, first, stays}: {bytes: number; first: number; stays?: number}) {
  const all = `about ${downloadTime(bytes)} with a 100 Mbit internet line`;
  const line = first > 0 && first < bytes * 0.9
    ? `The first tool works after ${sizeText(first)}. All of it takes ${all}; you can keep working meanwhile.`
    : `The download takes ${all}.`;
  return [line, staysLine(bytes, stays)].filter(Boolean).join(" ");
}

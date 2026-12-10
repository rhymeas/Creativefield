// Plain-language lines about what this computer can run (server/engine/hardware.ts), for the welcome screen
// and the first-start dialog. Exported pieces only; no component.
export type Drive = {path: string; freeGb: number};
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
/** Shown only when the models' drive is too full for the starter set and another drive has room. */
export function roomLine(computer: Computer) {
  if (!computer.otherDrive) return "";
  const need = Math.ceil(computer.recommendation.packs.reduce((sum, pack) => sum + pack.bytes, 0) / GB);
  const here = computer.modelsDrive ? `${computer.modelsDrive.path} has ${Math.floor(computer.modelsDrive.freeGb)} GB free` : "Its folder has too little room";
  return `CreativeField needs about ${need} GB of space. ${here}; ${computer.otherDrive.path} has ${Math.floor(computer.otherDrive.freeGb)} GB.`;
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

/** Room for a download with 5 GB to spare (server/engine/hardware.ts fitsOn). */
export const roomFor = (drive: Drive | undefined, bytes: number) => !!drive && drive.freeGb - bytes / GB >= 5;

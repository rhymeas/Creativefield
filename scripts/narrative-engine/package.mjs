// Packs the skill for download: public/downloads/cinematic-narrative-engine.zip (served by the app, offered in the Guide)
// plus a .sha256 of the skill's content, so test/narrative-engine-download.test.ts notices a ZIP older than the skill.
// Usage: node scripts/narrative-engine/package.mjs   (pure Node, no system zip or tar needed)
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

export const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
export const NAME = "cinematic-narrative-engine";
const LEAVE_OUT = new Set(["install.mjs", "package.mjs", "__pycache__"]);

/** The files that go into the download, as paths relative to the skill folder, sorted. */
export function skillFiles(dir = SKILL_DIR) {
  const out = [];
  const walk = (at) => {
    for (const name of readdirSync(at).sort()) {
      if (LEAVE_OUT.has(name)) continue;
      const full = join(at, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(dir, full).split("\\").join("/"));
    }
  };
  walk(dir);
  return out;
}

/** One hash over names and contents, line endings normalised, so a checkout on any OS gives the same value. */
export function skillHash(dir = SKILL_DIR) {
  const hash = createHash("sha256");
  for (const file of skillFiles(dir)) {
    hash.update(file + "\n");
    hash.update(readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n"));
  }
  return hash.digest("hex");
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A plain deflate ZIP of the skill under one folder; fixed timestamps, so the same skill gives the same bytes. */
export function zipSkill(dir = SKILL_DIR) {
  const local = [], central = [];
  let offset = 0;
  for (const file of skillFiles(dir)) {
    const name = Buffer.from(`${NAME}/${file}`, "utf8");
    const data = readFileSync(join(dir, file));
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0, 10); head.writeUInt16LE(0x5b7d, 12); // 2025-11-29, a fixed date
    head.writeUInt32LE(crc, 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26); head.writeUInt16LE(0, 28);
    local.push(head, name, packed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10); entry.writeUInt16LE(0, 12); entry.writeUInt16LE(0x5b7d, 14);
    entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += head.length + name.length + packed.length;
  }
  const dirBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  const count = central.length / 2;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
  end.writeUInt32LE(dirBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dirBuf, end]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const outDir = join(SKILL_DIR, "..", "..", "public", "downloads");
  mkdirSync(outDir, { recursive: true });
  const zip = join(outDir, NAME + ".zip");
  writeFileSync(zip, zipSkill());
  writeFileSync(join(outDir, NAME + ".sha256"), skillHash() + "\n");
  console.log(`wrote ${relative(process.cwd(), zip)} (${statSync(zip).size} bytes)`);
}

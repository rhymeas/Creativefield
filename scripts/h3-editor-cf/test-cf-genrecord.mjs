// Every picture carries its generation record inside the PNG (cf-genrecord.js). Run: node scripts/h3-editor-cf/test-cf-genrecord.mjs
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { withText, readText, stamp } from "./editor/cf-genrecord.js";

// A real 1x1 PNG: signature, IHDR, IDAT, IEND.
function png() {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, "ascii"); data.copy(out, 8);
    out.writeUInt32BE(crc(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.from([0, 200, 100, 50]))), chunk("IEND", Buffer.alloc(0))]));
}

const record = { prompt: "FILM STILL: Ingrid at the wheel — ümlaut ok", seed: 4242, model: "MiniMax H3 Image" };
const stamped = withText(png(), "creativefield", JSON.stringify(record));
assert.deepEqual(JSON.parse(readText(stamped, "creativefield")), record);
assert.equal(readText(png(), "creativefield"), null);

// Every chunk's CRC is still right, so image tools open the file (zlib check of IDAT, CRC of each chunk).
{
  const b = Buffer.from(stamped);
  let at = 8, types = [];
  while (at < b.length) {
    const len = b.readUInt32BE(at), type = b.toString("ascii", at + 4, at + 8);
    types.push(type);
    at += 12 + len;
  }
  assert.deepEqual(types, ["IHDR", "iTXt", "IDAT", "IEND"]);
}

// Not a PNG: unchanged.
const jpeg = new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 255, 217, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
assert.equal(withText(jpeg, "creativefield", "x"), jpeg);

// stamp() on a Blob.
const blob = await stamp(new Blob([png()], { type: "image/png" }), record);
assert.equal(JSON.parse(readText(new Uint8Array(await blob.arrayBuffer()), "creativefield")).seed, 4242);
assert.equal(blob.type, "image/png");

console.log("cf-genrecord ok");

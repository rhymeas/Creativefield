// Every generation keeps its data (user 2026-11-27: "alle daten zu generierungen behalten und mitliefern, selbst wenn
// sie dupliziert werden"). A picture carries its record in two places:
// - inside the PNG itself, as a text chunk "creativefield", so the record goes along when the file is copied;
// - on the clip slot it fills, as `gen`, so the record goes along when the project is copied.
// The record holds the exact words the model received, the model and workflow, the seed, the size and the
// reference pictures. Cf_genrecord.py does the same for video takes.

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// An iTXt chunk (UTF-8, uncompressed): keyword \0 flag 0, method 0, language \0, translated keyword \0, text.
export function textChunk(keyword, text) {
  const enc = new TextEncoder();
  const body = new Uint8Array([...enc.encode(keyword), 0, 0, 0, 0, 0, ...enc.encode(text)]);
  const type = enc.encode("iTXt");
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  out.set(type, 4);
  out.set(body, 8);
  view.setUint32(8 + body.length, crc32(new Uint8Array([...type, ...body])));
  return out;
}

// The PNG with the chunk inserted right after IHDR. A file that is not a PNG comes back unchanged.
export function withText(bytes, keyword, text) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || sig.some((b, i) => bytes[i] !== b)) return bytes;
  const ihdrEnd = 8 + 12 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(8);
  const chunk = textChunk(keyword, text);
  const out = new Uint8Array(bytes.length + chunk.length);
  out.set(bytes.subarray(0, ihdrEnd), 0);
  out.set(chunk, ihdrEnd);
  out.set(bytes.subarray(ihdrEnd), ihdrEnd + chunk.length);
  return out;
}

// Reads the chunk back (for tests and for anyone checking a file).
export function readText(bytes, keyword) {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const dec = new TextDecoder();
  for (let at = 8; at + 12 <= bytes.length;) {
    const len = view.getUint32(at);
    const type = dec.decode(bytes.subarray(at + 4, at + 8));
    if (type === "iTXt") {
      const body = bytes.subarray(at + 8, at + 8 + len);
      const zero = body.indexOf(0);
      if (dec.decode(body.subarray(0, zero)) === keyword) {
        let p = zero + 3;                       // flag, method
        p = body.indexOf(0, p) + 1;             // language
        p = body.indexOf(0, p) + 1;             // translated keyword
        return dec.decode(body.subarray(p));
      }
    }
    at += 12 + len;
  }
  return null;
}

export async function stamp(blob, record) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return new Blob([withText(bytes, "creativefield", JSON.stringify(record))], { type: blob.type || "image/png" });
}

/* A fast PNG packer for pictures the app sends to its own server. The browser's own PNG encoder took about
   1.1 s for a 1920 x 1088 photo; this one takes about 0.15 s: the pixels are read once, written without a row filter
   and packed by the browser's built-in deflate (CompressionStream), which runs natively. The file is a plain, valid
   PNG (8-bit RGB, or RGBA when any pixel is not fully opaque) that the server's strict check reads like any other. */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(parts: readonly Uint8Array[]): number {
  let c = 0xffffffff;
  for (const bytes of parts) for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array[] {
  const head = new Uint8Array(8), name = new TextEncoder().encode(type), tail = new Uint8Array(4);
  new DataView(head.buffer).setUint32(0, data.length);
  head.set(name, 4);
  new DataView(tail.buffer).setUint32(0, crc32([name, data]));
  return [head, data, tail];
}

/** True when the browser can pack PNGs this way (it can since 2023); otherwise callers use canvas.toBlob. */
export const canPackPng = (): boolean => typeof CompressionStream === "function";

/** RGBA pixels (as getImageData gives them) as a PNG file. */
export async function encodePng(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Promise<Blob> {
  let opaque = true;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) { opaque = false; break; }
  const channels = opaque ? 3 : 4, stride = width * channels;
  const rows = new Uint8Array((stride + 1) * height); // each row: filter byte 0 (none), then its pixels
  if (opaque) {
    for (let y = 0, from = 0, to = 0; y < height; y++) {
      to++; // the row's filter byte stays 0
      for (let x = 0; x < width; x++, from += 4) { rows[to++] = rgba[from]; rows[to++] = rgba[from + 1]; rows[to++] = rgba[from + 2]; }
    }
  } else {
    for (let y = 0; y < height; y++) rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (stride + 1) + 1);
  }
  const packed = new Uint8Array(await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, width); view.setUint32(4, height);
  header[8] = 8; header[9] = opaque ? 2 : 6; // 8 bits per channel; RGB or RGBA; compression, filter, interlace 0
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Blob([signature, ...chunk("IHDR", header), ...chunk("IDAT", packed), ...chunk("IEND", new Uint8Array(0))], {type: "image/png"});
}

/** A canvas as a PNG file: packed here when the browser can, else by the browser's own encoder. */
export async function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  if (canPackPng() && canvas.width > 0 && canvas.height > 0) {
    const context = canvas.getContext("2d");
    if (context) return encodePng(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
  }
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("The image could not be exported."))), "image/png"));
}

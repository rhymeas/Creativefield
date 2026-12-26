// Run once in the clean hosted image. Desktop and dev builds don't carry extra copies.
import {readFile, readdir, writeFile} from "node:fs/promises";
import {join, resolve} from "node:path";
import {brotliCompressSync, constants, gzipSync} from "node:zlib";
import {pathToFileURL} from "node:url";

export async function compressWeb(root) {
  const assets = join(root, "assets");
  let files = 0, raw = 0, br = 0, gzip = 0;
  for (const name of await readdir(assets)) {
    if (!/\.(js|css)$/.test(name)) continue;
    const file = join(assets, name);
    const bytes = await readFile(file);
    if (bytes.length < 1024) continue;
    const compact = brotliCompressSync(bytes, {params: {
      [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
      [constants.BROTLI_PARAM_QUALITY]: 11,
    }});
    const zipped = gzipSync(bytes, {level: 7});
    await writeFile(file + ".br", compact);
    await writeFile(file + ".gz", zipped);
    files++;
    raw += bytes.length;
    br += compact.length;
    gzip += zipped.length;
  }
  if (!files) throw new Error("No web assets to compress");
  // Outside the public directories. Written last so an incomplete build stays usable.
  await writeFile(join(root, ".web-compressed"), "1\n");
  return {files, raw, br, gzip};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log("Compressed hosted assets", await compressWeb(resolve(process.argv[2] ?? "dist")));
}

// Draws a journal film and everything its article shows: the wide and the phone film, the step loops and the pictures.
// Usage: JOURNAL_MEDIA_DIR=<folder> node render.mjs <slug>...   (no slug: every film)
import {bundle} from "@remotion/bundler";
import {getCompositions, renderMedia, renderStill} from "@remotion/renderer";
import {execFileSync} from "node:child_process";
import {mkdirSync, rmSync, statSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {films, output, readGuides} from "../edition.mjs";
import {hold} from "./lock.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), media = process.env.JOURNAL_MEDIA_DIR;
if (!media) throw new Error("Set JOURNAL_MEDIA_DIR to the folder with the recordings.");
const work = path.join(media, "work"), recipes = new Map(films(readGuides()).map(film => [film.slug, film]));
mkdirSync(work, {recursive: true});
/** Loading a page from the local server now and then stalls on a busy computer; the same call then works. */
const again = async (what, tries = 4) => { for (let i = 1; ; i++) try { return await what(); } catch (error) { if (i === tries) throw error; console.log(`Try ${i} stopped: ${String(error.message).slice(0, 90)}`); } };
const ffmpeg = args => execFileSync("ffmpeg", ["-y", "-v", "error", ...args]);
const size = file => `${path.basename(file)} ${(statSync(file).size / 1e6).toFixed(2)} MB`;

await hold();
const serveUrl = await bundle({entryPoint: path.join(here, "src/Root.tsx"), publicDir: path.join(media, "public"), symlinkPublicDir: true, outDir: path.join(work, "bundle")});
// One local server for every page; the default port is often taken by another project.
const port = 3917, all = await again(() => getCompositions(serveUrl, {port})), wanted = process.argv.slice(2);
const slugs = [...new Set(all.map(c => c.id.split("--")[0]))].filter(slug => !wanted.length || wanted.includes(slug));
if (wanted.some(slug => !slugs.includes(slug))) throw new Error("Unknown film: " + wanted.filter(slug => !slugs.includes(slug)));

for (const slug of slugs) {
  if (!recipes.has(slug)) { if (wanted.length) throw new Error(slug + " has no guide and no entry in episodes.mjs"); continue; }
  const out = path.resolve(here, "../../..", path.dirname(output(recipes.get(slug))));
  mkdirSync(out, {recursive: true});
  const comp = frame => all.find(c => c.id === `${slug}--${frame}`), {steps, thumb, compare} = comp("wide").defaultProps;
  const draw = async (frame, name, range) => {
    const composition = comp(frame), master = path.join(work, `${slug}${name}.mp4`), file = path.join(out, `${slug}${name}.mp4`), first = range?.[0] ?? 0;
    await again(() => renderMedia({timeoutInMilliseconds: 90000, composition, serveUrl, port, codec: "h264", colorSpace: "bt709", pixelFormat: "yuv420p", crf: 10, jpegQuality: 96, muted: !composition.defaultProps.sound || frame === "step", audioCodec: "aac", concurrency: 6, outputLocation: master, inputProps: composition.defaultProps, frameRange: range ? [range[0], range[1] - 1] : null}));
    ffmpeg(["-i", master, ...(composition.defaultProps.sound && frame !== "step" ? ["-c:a", "aac", "-b:a", "160k"] : ["-an"]), "-c:v", "libx264", "-preset", "veryslow", "-crf", "27", ...(frame === "phone" ? ["-vf", "scale=864:-2:flags=lanczos"] : []), "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", "-map_metadata", "-1", file]);
    await picture(frame, name, first);
    rmSync(master);
    console.log(size(file));
  };
  const picture = async (frame, name, at, width) => {
    const composition = comp(frame), png = path.join(work, `${slug}${name}.png`), file = path.join(out, `${slug}${name}.webp`);
    await again(() => renderStill({timeoutInMilliseconds: 90000, composition, serveUrl, port, frame: at, output: png, inputProps: composition.defaultProps}));
    ffmpeg(["-i", png, ...(width ? ["-vf", `scale=${width}:-2:flags=lanczos`] : []), "-quality", "84", file]);
    rmSync(png);
  };
  await draw("wide", "");
  await draw("phone", "-phone");
  for (const [i, range] of steps.entries()) await draw("step", `-${i + 1}`, range);
  await picture("step", "-thumb", thumb, 960);
  // The two pictures under the divider of the article, in full.
  for (const [side, img] of Object.entries(compare ?? {}))
    ffmpeg(["-i", path.join(media, "public", img), "-vf", "scale='min(1920,iw)':-2:flags=lanczos", "-quality", "86", path.join(out, `${slug}-${side}.webp`)]);
}

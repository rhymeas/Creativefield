// The blog's list covers: node scripts/journal-films/covers.mjs [contact-sheet.jpg]
// One clean frame per post, without words, logos or cut interface text, taken from pictures and clips we already
// publish. Posts whose film is recorded in the app (studio films) keep their own -thumb.webp and are not listed.
// Pick by eye: run with a sheet path and look at it. No two posts may show the same picture (test/journal.test.ts).
import {execFileSync} from "node:child_process";
import {mkdirSync} from "node:fs";
import sharp from "sharp";

const out = "public/examples/journal/covers";
const J = "public/examples/journal/", F = "public/examples/features/", E = "public/examples/effects/", N = "public/examples/nav/";
const M = "public/examples/menu/", P = "public/examples/promo/", L = "public/examples/landing/", X = J + "the-last-crossing/", H = J + "maya-heist/";
const S = "scripts/journal-films/sources/";
/** slug: [source, second in a clip, part of the frame to keep as [left, top, width, height] in 0..1] */
const PICKS = {
  // Canvas
  "canvas-workbench": [J + "canvas-mode/thumb.webp", 0, [0, .08, 1, .76]],
  "canvas-create": [P + "angles.webp", 0, [0, .14, 1, .76]],
  "canvas-modify": [F + "edit.mp4", .2, [.27, 0, .46, .64]],
  "canvas-style": [F + "new-look.mp4", 2.3, [.12, 0, .76, 1]],
  "canvas-variations": ["public/examples/showcase/character-1.png", 0, [0, .02, 1, .5]],
  "render-drawing": [X + "storyboard.webp", 0, [.01, .01, .48, .48]],
  "virtual-fitting": [M + "identity.mp4", 1.2],
  "extract-swatches": [M + "fotofield.mp4", .2],
  "canvas-model": ["public/examples/welcome-3d.webp", 0, [0, .12, 1, .64]],
  "continue-shot": [L + "coast-road.webp"],
  "canvas-restyle": [E + "four_seasons.webp"],
  "canvas-in-four-k": [J + "views-frames-sound/views.webp", 0, [.215, .2, .17, .76]],
  "fibo-on-canvas": [S + "copper.webp", 0, [.554, .58, .183, .32]],
  // Kept for guides whose recorded film is not published yet; a recorded guide shows its own first frame.
  "canvas-view": [J + "views-frames-sound/views.webp", 0, [.615, .2, .17, .76]],
  "canvas-animate": [F + "swap-thing.jpg", 0, [.24, 0, .52, 1]],
  "clean-cutout": [J + "layers-and-materials/swaps.webp", 0, [.005, .085, .235, .2]],
  // Image
  "photo-layers": [M + "edit.mp4", 1.6],
  "light-direction": [X + "ingrid.webp", 0, [0, 0, .38, .62]],
  "picture-brief": [L + "seagull.webp"],
  "reference-pair": [J + "layers-and-materials/layers.webp", 0, [.5, 0, .5, 1]],
  "find-objects": [J + "views-frames-sound/plate.webp"],
  "soft-masks": [F + "effects.mp4", 1.1],
  "small-repairs": [F + "fotofield.jpg", 0, [.25, .2, .5, .7]],
  "clean-plate": [M + "remix-studio.mp4", .2],
  "rebuild-layers": [M + "edit.mp4", .2],
  "turn-product": [F + "angles.mp4", .1],
  "image-upscale": [M + "upscale.mp4", 1.5],
  "detail-redraw": [J + "image-model-bakeoff/upscale-chromalock.webp", 0, [.76, .39, .235, .195]],
  "character-angles": [J + "views-frames-sound/sheet.webp"],
  "save-character": [X + "jonas.webp"],
  "cast-scene": [F + "storyboard.mp4", 1.2],
  "product-spot": [J + "ideogram-light/film.mp4", .6, [.3, .2, .4, .6]],
  "remix-set": [F + "relight.mp4", .2, [.24, 0, .52, 1]],
  "characters": ["public/examples/showcase/character-3.png", 0, [0, .02, 1, .5]],
  "local-image-model-bakeoff": [J + "image-model-bakeoff/genre-5-t2i.webp", 0, [.01, .1, .235, .4]],
  "layers-first": [J + "layers-and-materials/film.mp4", 52.7, [.2, .27, .6, .63]],
  "h3-image-lite": [S + "bread.webp", 0, [.06, .1, .88, .46]],
  "slim-materials": [J + "ideogram-light/film.mp4", 9.5, [.3, .2, .4, .6]],
  // Video
  "film-cut": [F + "storyboard.mp4", 2.3],
  "keyframe-timeline": [P + "video-studio.webp", 0, [0, .1, 1, .78]],
  "first-video": [L + "jump.webp"],
  "effects-clip": [P + "effects-lab.mp4", 2.1, [0, .12, 1, .8]],
  "trim-frames": [X + "sh080.mp4", 1.2],
  "edit-clip": [F + "edit.mp4", 2.3, [.27, .12, .46, .72]],
  "change-look": [P + "new-look.webp", 0, [0, .12, 1, .76]],
  "wider-frame": [L + "hero-reel.webp"],
  "object-swap": [P + "swap-thing.webp", 0, [0, .2, 1, .76]],
  "recast-shot": [F + "openjutsu.mp4", 1.6, [.15, 0, .7, 1]],
  "copy-performance": [P + "copy-moves.mp4", 2.1, [0, .04, 1, .84]],
  "enhance-clip": [H + "throw.webp"],
  "timing-a-transition": [H + "cut-v12.mp4", 70.3],
  "short-film": [H + "gull.webp"],
  "block-camera": [F + "block-shot.mp4", .2, [.25, 0, .75, 1]],
  "new-background": [F + "openjutsu.mp4", .2, [.15, 0, .7, 1]],
  "create-video": [F + "create-video.mp4", .2],
  "film-studio": [P + "film-studio.webp", 0, [0, .08, 1, .76]],
  "film-studio-effects": [E + "storm_magic.webp"],
  "a-frame-to-keep": [J + "layers-and-materials/mix.webp", 0, [0, .2, 1, .42]],
  "words-to-video": [S + "pier.webp"],
  // Sound
  "voice-line": [P + "talk.webp", 0, [0, .08, 1, .8]],
  "sound-cues": [X + "sh066.mp4", .1],
  "extract-track": [M + "director.mp4", .2],
  "preserve-track": [P + "persona-studio.webp", 0, [0, .1, 1, .8]],
  "mute-clip": [X + "fjord.webp"],
  "replace-track": [P + "beach-portrait.mp4", .5, [0, .14, 1, .5]],
  "mix-tracks": [X + "wheelhouse.webp"],
  // 3D
  "model-review": [N + "model3d-normals.mp4", .2],
  "picture-to-model": [M + "model3d.mp4", .2],
  "text-to-model": ["public/examples/showcase/character-4.png", 0, [0, .02, 1, .5]],
  "map-texture": ["public/examples/showcase/character-2.png", 0, [0, .02, 1, .5]],
  "mesh-copy": [N + "model3d-edges.jpg"],
  "choose-3d-route": [N + "model3d-shaded.jpg"],
  // Studio
  "studio-start": [L + "binoculars.webp"],
  "simple-chat": [E + "blooming_flowers.webp"],
  "project-boundaries": [H + "cut-v12.mp4", 90.8],
  "library-assets": [X + "ferry.webp", 0, [.34, .2, .32, .57]],
  "read-a-run": [L + "pier.webp"],
  "ready-models": [X + "sh096.mp4", 1.6],
  "node-editor": [X + "sh032.mp4", 1.2],
  "workflow-entry": [H + "pedal.webp"],
  "run-location": [H + "cut-v12.mp4", 131.7],
  "a-second-reading": [X + "sh066.mp4", 1.1],
  "after-the-edit": [L + "dusk.webp"],
  "opening-the-studio": [L + "hero-reel.mp4", 11.2],
  "your-workspace": [E + "truman_show.webp", 0, [0, 0, 1, .8]],
  "one-workflow": [J + "film-studio-simple-chat/portrait.mp4", 3.4, [0, .18, 1, .45]],
  // Release notes
  "which-version": [P + "reshoot.webp", 0, [0, .1, 1, .8]],
  "ideogram-light": [J + "ideogram-light/film.mp4", 5.1, [.3, .2, .45, .62]],
  "layers-and-materials": [J + "layers-and-materials/swaps.webp", 0, [.505, .085, .235, .2]],
  "own-add-ons": [P + "block-shot.webp", 0, [0, .2, 1, .76]],
  "views-frames-sound": [J + "views-frames-sound/film.webp", 0, [.335, .185, .33, .44]],
  "canvas-mode": [J + "canvas-mode/before-after.webp"],
  "film-studio-simple-chat": [J + "film-studio-simple-chat/portrait.webp", 0, [0, .2, 1, .45]],
  // Films, shown wide
  "the-last-crossing": [X + "film.webp"],
  "maya-heist": [H + "pier.webp"],
  "miniature-film-set": [J + "miniature-set/thumb.webp"],
};
const WIDE = new Set(["the-last-crossing", "maya-heist", "miniature-film-set"]);

mkdirSync(out, {recursive: true});
const done = [];
for (const [slug, pick] of Object.entries(PICKS)) {
  const [source, at = 0, keep] = pick;
  const input = source.endsWith(".mp4")
    ? execFileSync("ffmpeg", ["-v", "error", "-ss", String(at), "-i", source, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"], {maxBuffer: 1 << 27})
    : source;
  let image = sharp(input);
  if (keep) {
    const {width, height} = await image.metadata(), [x, y, w, h] = keep;
    image = sharp(await image.extract({left: Math.round(x * width), top: Math.round(y * height), width: Math.floor(w * width), height: Math.floor(h * height)}).png().toBuffer());
  }
  const [width, height] = WIDE.has(slug) ? [1280, 720] : [800, 600];
  const file = `${out}/${slug}.webp`;
  await image.resize(width, height, {fit: "cover"}).flatten({background: "#0c0d0f"}).webp({quality: 78}).toFile(file);
  done.push([slug, file]);
}
console.log(done.length, "covers in", out);

if (process.argv[2]) {
  const W = 300, H0 = 225, cols = 6, comp = [];
  for (const [i, [slug, file]] of done.entries()) {
    const left = (i % cols) * (W + 6), top = Math.floor(i / cols) * (H0 + 24);
    comp.push({input: await sharp(file).resize(W, H0, {fit: "contain", background: "#444"}).png().toBuffer(), left, top});
    comp.push({input: Buffer.from(`<svg width="${W}" height="22"><text x="2" y="16" font-size="14" font-family="Arial" fill="#ff0">${slug}</text></svg>`), left, top: top + H0});
  }
  await sharp({create: {width: cols * (W + 6), height: Math.ceil(done.length / cols) * (H0 + 24), channels: 3, background: "#111"}}).composite(comp).jpeg({quality: 82}).toFile(process.argv[2]);
}

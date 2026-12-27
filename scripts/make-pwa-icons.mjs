// Renders every app icon from the one logo mark (src/assets/creativefield-mark.svg): the yellow C alone on the app's
// black (user direction 2026-12-10).
// Writes: public/icons/* (home screen and browser tab), build/icon.png (desktop app), desktop/tray.png (tray).
// Also public/icons/social.jpg, the preview picture of a shared link.
// public/favicon.svg is not written: the journal film builder signs its films with it (scripts/journal-films).
// Run: node scripts/make-pwa-icons.mjs   (needs sharp)
import {readFile,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import sharp from "sharp";

const file=rel=>fileURLToPath(new URL(`../${rel}`,import.meta.url));

const MARK=await readFile(file("src/assets/creativefield-mark.svg"),"utf8");
const part=(pattern)=>{const found=MARK.match(pattern)?.[1];if(!found)throw new Error(`The logo mark has no ${pattern}`);return found;};
const BLACK=part(/<rect[^>]*fill="(#[0-9a-f]+)"/i), YELLOW=part(/<path[^>]*fill="(#[0-9a-f]+)"/i), C=part(/<path[^>]*\sd="([^"]+)"/i);
// The C alone, trimmed to its own ink, large enough to shrink from.
const ink=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="2048" viewBox="0 0 512 512"><path fill="${YELLOW}" fill-rule="evenodd" d="${C}"/></svg>`)).trim().png().toBuffer();

/** A square of `size` with the C `share` of its height tall, centred; `radius` rounds the tile (0 = full bleed). */
async function icon(size,share,radius,target){
  const mark=await sharp(ink).resize({height:Math.round(size*share)}).png().toBuffer();
  const {width=0,height=0}=await sharp(mark).metadata();
  const tile=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" fill="${BLACK}"/></svg>`);
  await writeFile(file(target),await sharp(tile).composite([{input:mark,left:Math.round((size-width)/2),top:Math.round((size-height)/2)}]).png().toBuffer());
}

await icon(192,0.56,Math.round(192*0.22),"public/icons/icon-192.png");
await icon(512,0.56,Math.round(512*0.22),"public/icons/icon-512.png");
// iOS rounds the corners itself and shows transparency as black: full bleed.
await icon(180,0.56,0,"public/icons/apple-touch-icon.png");
// Maskable: full bleed, the C well inside the central safe circle.
await icon(512,0.46,0,"public/icons/icon-maskable-512.png");
// Browser tab: the mark itself, a vector at every size (server/ui.ts sends it for /favicon.ico too).
await writeFile(file("public/icons/favicon.svg"),MARK);
await icon(64,0.6,Math.round(64*0.22),"public/icons/favicon-64.png");
await icon(512,0.56,Math.round(512*0.22),"build/icon.png");
await icon(32,0.66,7,"desktop/tray.png");
// The picture a shared link shows (index.html og:image): a still from our own film with the logo, darkened below it.
const wordmark=await sharp(file("src/assets/creativefield-wordmark.svg"),{density:200}).resize({width:560}).png().toBuffer();
const {height:wordHeight=0}=await sharp(wordmark).metadata();
const shade=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><linearGradient id="s" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${BLACK}" stop-opacity="0.85"/><stop offset="0.55" stop-color="${BLACK}" stop-opacity="0"/></linearGradient><rect width="1200" height="630" fill="url(#s)"/></svg>`);
await sharp(file("public/examples/landing/pier.webp")).resize(1200,630).composite([{input:shade},{input:wordmark,left:64,top:630-64-wordHeight}]).jpeg({quality:86,mozjpeg:true}).toFile(file("public/icons/social.jpg"));
console.log("icons written");

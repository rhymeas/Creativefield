// Renders every app icon from the brand logo (src/assets/creativefield-logo.png, the largest copy): its yellow C alone on the
// app's black (user direction 2026-12-10). The C is cut from the same file the top bar shows, so it never drifts.
// Writes: public/icons/* (home screen), public/favicon.svg (browser tab), build/icon.png (desktop app),
// desktop/tray.png (tray). Run: node scripts/make-pwa-icons.mjs   (needs sharp)
import {readFile,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import sharp from "sharp";

const BLACK="#0f1113";
const file=rel=>fileURLToPath(new URL(`../${rel}`,import.meta.url));

/** The C: the logo's first letter. Its ink runs from the first inked row to the empty band above "Field",
    and from the first inked column to the empty gap before the "r". */
const LOGO=file("src/assets/creativefield-logo.png");
async function cutC(){
  const {data,info}=await sharp(LOGO).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const ink=(x,y)=>data[(y*info.width+x)*4+3]>40;
  const rowHasInk=y=>{for(let x=0;x<info.width;x++)if(ink(x,y))return true;return false;};
  let top=0; while(!rowHasInk(top))top++;
  let bottom=top; while(rowHasInk(bottom+1))bottom++;
  const columnHasInk=x=>{for(let y=top;y<=bottom;y++)if(ink(x,y))return true;return false;};
  let left=0; while(!columnHasInk(left))left++;
  let right=left; while(columnHasInk(right+1))right++;
  // The C is shorter than the line's tallest letters (t, i): trim its own rows.
  let cTop=bottom, cBottom=top;
  for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++)if(ink(x,y)){cTop=Math.min(cTop,y);cBottom=Math.max(cBottom,y);}
  return sharp(LOGO).extract({left,top:cTop,width:right-left+1,height:cBottom-cTop+1}).png().toBuffer();
}
const C=await cutC();

/** A square of `size` with the C `share` of its height tall, centred; `radius` rounds the tile (0 = full bleed). */
async function icon(size,share,radius,target){
  const mark=await sharp(C).resize({height:Math.round(size*share)}).png().toBuffer();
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
// Browser tab: the server sends public/favicon.svg; it carries the rendered C so the tab matches the other icons.
await icon(64,0.6,Math.round(64*0.22),"public/icons/favicon-64.png");
const tab=await readFile(file("public/icons/favicon-64.png"));
await writeFile(file("public/favicon.svg"),`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="32" height="32" role="img" aria-label="CreativeField"><image width="64" height="64" href="data:image/png;base64,${tab.toString("base64")}"/></svg>
`);
await icon(512,0.56,Math.round(512*0.22),"build/icon.png");
await icon(32,0.66,7,"desktop/tray.png");
console.log("icons written");

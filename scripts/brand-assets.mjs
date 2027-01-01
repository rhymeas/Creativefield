// The brand colour and its ink have one source, src/ds/brand.json. The app's server imports it and the H3 editor theme
// gets it when it is applied. Files that cannot read anything at rest (tokens.css, the desktop start window, the logo
// SVGs) repeat it, and this script writes them. Change the colour: edit brand.json, run `npm run brand`.
// test/brand-color.test.ts fails while a file is behind, or when the colour is typed anywhere else.
import {existsSync,readFileSync,writeFileSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const ROOT=fileURLToPath(new URL("..",import.meta.url));
/** Written by the name of the CSS variable. */
const STYLES=["desktop/splash.html","src/ds/tokens.css"];
/** Written by replacing the colour tokens.css still holds, so tokens.css comes last. */
const PICTURES=["public/icons/favicon.svg","src/assets/creativefield-mark.svg","src/assets/creativefield-wordmark.svg",
  "public/examples/journal/own-add-ons/flow.svg","public/examples/journal/own-add-ons/thumb.svg"];
export const GENERATED=[...PICTURES,...STYLES];

export const rgbOf=(hex)=>[1,3,5].map((at)=>parseInt(hex.slice(at,at+2),16)).join(", ");

export function readBrand(root=ROOT){
  const brand=JSON.parse(readFileSync(path.join(root,"src/ds/brand.json"),"utf8"));
  for(const key of ["color","ink"])if(!/^#[0-9a-f]{6}$/i.test(brand[key]))throw new Error(`src/ds/brand.json: ${key} must be #RRGGBB`);
  return brand;
}

/** The generated files that are behind the source, with their new text. A file a partial copy lacks (Docker) is skipped. */
export function staleBrandFiles(root=ROOT){
  const {color,ink}=readBrand(root);
  const read=(file)=>readFileSync(path.join(root,file),"utf8");
  const old=read("src/ds/tokens.css").match(/--brand:\s*(#[0-9a-f]{6})/i)?.[1];
  if(!old)throw new Error("src/ds/tokens.css has no --brand");
  const values={"--brand":color,"--brand-rgb":rgbOf(color),"--text-on-brand":ink};
  const named=(text)=>Object.entries(values).reduce((out,[name,value])=>out.replace(new RegExp(`(${name}:\\s*)[^;}]+(?=[;}])`,"g"),`$1${value}`),text);
  const replaced=(text,file)=>{
    if(old.toLowerCase()===color.toLowerCase())return text.replace(new RegExp(old,"gi"),color);
    if(new RegExp(old,"i").test(text)&&new RegExp(color,"i").test(text))throw new Error(`${file} already uses ${color} for something else; choose another colour`);
    return text.replace(new RegExp(old,"gi"),color);
  };
  return GENERATED.filter((file)=>existsSync(path.join(root,file))).map((file)=>{
    const before=read(file);
    return {file,before,after:STYLES.includes(file)?named(before):replaced(before,file)};
  }).filter(({before,after})=>before!==after);
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const stale=staleBrandFiles();
  for(const {file,after} of stale){writeFileSync(path.join(ROOT,file),after);console.log(`[brand] ${file}`);}
  // The PNG icons are drawn from the logo mark; only a changed mark needs them again.
  if(stale.some(({file})=>file==="src/assets/creativefield-mark.svg"))await import("./make-pwa-icons.mjs");
  console.log(`[brand] ${readBrand().color}: ${stale.length?`${stale.length} files written`:"everything is up to date"}`);
}

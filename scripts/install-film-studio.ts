/* The Film Studio in any ComfyUI, from a command line (for developers and servers; people press Install in the app).
   Same code as the app: server/engine/film-studio-pack.ts. Works on Windows, Mac and Linux, without git.
     npx tsx scripts/install-film-studio.ts <ComfyUI folder> <that ComfyUI's python>
   A copy the app did not place is kept beside the new one as <name>.before-creativefield.disabled. */
import {existsSync} from "node:fs";
import path from "node:path";
import {ensureFilmStudio} from "../server/engine/film-studio-pack";

const [comfy, python] = process.argv.slice(2);
const customNodes = comfy && path.join(path.resolve(comfy), "custom_nodes");
if (!customNodes || !existsSync(customNodes) || !python || !existsSync(python)) {
  console.error("Usage: npx tsx scripts/install-film-studio.ts <ComfyUI folder> <that ComfyUI's python>");
  process.exit(2);
}
ensureFilmStudio(customNodes, {python: {python}, replaceUnstamped: true, log: console.log}).then(
  ({placed}) => console.log(placed.length ? `Placed: ${placed.join(", ")}. Restart ComfyUI.` : "Everything is up to date."),
  error => { console.error((error as Error).message); process.exit(1); });

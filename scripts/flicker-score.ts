// Flicker score of one or more clips (server/video-flicker.ts): the share of fine detail that jumps instead of moving.
// Usage: npx tsx scripts/flicker-score.ts <clip>[=label][@w:h:x:y crop] ...   (add --frames to print every frame's score)
import {flickerOf} from "../server/video-flicker";

const args = process.argv.slice(2), perFrame = args.includes("--frames");
const clips = args.filter(a => !a.startsWith("--")).map(a => {
  const [left, crop] = a.split("@"), [file, label] = left.split("=");
  return {file, label: label ?? file.split(/[\\/]/).pop()!, crop};
});
if (!clips.length) { console.error("Usage: npx tsx scripts/flicker-score.ts <clip>[=label][@w:h:x:y] ... [--frames]"); process.exit(2); }
console.log("flicker  p90    detail  pump   frames  spikes  clip");
for (const c of clips) {
  const started = Date.now(), s = await flickerOf(c.file, 384, c.crop);
  console.log(`${s.flicker.toFixed(2).padStart(6)}  ${s.flickerP90.toFixed(1).padStart(5)}  ${s.detail.toFixed(2).padStart(6)}  ${s.pump.toFixed(2).padStart(5)}  ${String(s.frames).padStart(6)}  ${String(s.spikes.length).padStart(6)}  ${c.label}  (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  if (perFrame) console.log("         " + s.perFrame.join(" "));
}

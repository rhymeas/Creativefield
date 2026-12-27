// CreativeField: a storyboard before anything renders (user 2026-11-27: "the same storyboard style as standard").
// Generate > Storyboard sketches every shot on the timeline that has words and no sketch yet: a rough grey marker
// panel at 0.5 MP from the app's FLUX 3 Klein workflow, a few seconds each. The sketch stays with the clip (cf_board)
// and shows on its placeholder in the timeline and the viewer until the shot is rendered or has a frame picture.
// It is never a frame: nothing is pinned, so the shot renders from its words and references as before.

import * as problem from "./cf-problem.js";

export const BOARD_STYLE = "Rough storyboard frame, loose grey marker and pencil sketch on white paper, film storyboard panel, 16:9, simple shapes, strong composition, no text, no captions.";

// The sketch's words: the style, then the camera, then what happens, @names as their descriptions.
export function boardPrompt(clip, cast, pictureWords) {
  return [BOARD_STYLE, String(clip.camera || "").trim(), pictureWords(String(clip.action || ""), [], cast)].filter(Boolean).join(" ");
}

let running = false;
export async function storyboard(t) {
  if (running) return t.toast("The storyboard is still being drawn.");
  const order = [...(t.state.project.timeline || [])].sort((a, b) => a.start - b.start).map((item) => t.clipOf(item.clip));
  const todo = order.filter((clip, i) => clip && order.indexOf(clip) === i && clip.kind !== "footage" && !clip.cf_board && String(clip.action || "").trim());
  if (!todo.length) return t.toast("Every shot with words already has a sketch.");
  running = true;
  const [w, h] = t.frame.sizeAt("16:9", 0.5);
  const started = Date.now();
  try {
    for (const [n, clip] of todo.entries()) {
      t.toast("Sketching " + clip.name + " (" + (n + 1) + " of " + todo.length + ")...");
      const { blob } = await t.frame.picture(boardPrompt(clip, t.state.project.cast || [], t.frame.pictureWords), "klein", [], w, h, t);
      const asset = await t.upload(new File([blob], clip.id + "_board.png", { type: "image/png" }), "The sketch of " + clip.name);
      const live = t.clipOf(clip.id);
      if (!live) continue;
      live.cf_board = asset;
      t.save();
      t.renderAll();
    }
    t.toast("Storyboard ready: " + todo.length + (todo.length === 1 ? " sketch" : " sketches") + " in " + Math.round((Date.now() - started) / 1000) + " s.");
  } catch (error) {
    problem.failed("The storyboard was not finished", error, { retry: () => storyboard(t) });
  } finally {
    running = false;
  }
}

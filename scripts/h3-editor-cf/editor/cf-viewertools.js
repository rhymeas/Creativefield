// CreativeField: more ways to change a picture in the full view of a reference or a frame (user 2026-11-30: "Quick
// edit, crop and Replace ... we play a lot with it ... just add a new prompt free-form, a new picture is generated and
// replaces it automatically").
//   - A prompt field in the viewer's bar. Once it has words, Edit changes the shown picture as they say (MiniMax H3
//     Image with the picture as reference 1, at its own shape and 6 MP), and New draws a fresh picture from the words
//     with the reference's own template (cf-refgen.wordsFor: a character sheet, a location plate, a prop sheet). Enter
//     is Edit. The result replaces the picture at once, as Upscale and Annotate do; undo brings the old one back.
//   - Crop: drag a frame over what to keep, Apply cuts the picture to it.
// Both run through the viewer's work() (cf-refs.view): working -> the new picture shown, or the error and the old one.
import { wordsFor } from "./cf-refgen.js";

const MEGAPIXELS = 6;   // as Generate reference draws them

/** A picture's shape at `mp` megapixels, in steps of 32. Pure. */
export function sizeFor(w, h, mp = MEGAPIXELS) {
  const ratio = w > 0 && h > 0 ? w / h : 16 / 9;
  const tall = Math.sqrt((mp * 1e6) / ratio);
  return [Math.round((tall * ratio) / 32) * 32, Math.round(tall / 32) * 32];
}

/** The words for Edit: the change, and everything else kept as the picture shows it. The LOOK line keeps the project's
 *  style from being added (cf-frame.picture); the REFERENCES line names the picture as the one to change. Pure. */
export function editWords(change) {
  return "Change this picture: " + String(change || "").trim() + "\n"
    + "Keep everything else exactly as it is: the same people, place and objects, the same framing, layout, light, colours and picture quality.\n"
    + "LOOK: the reference picture's own look\n"
    + "REFERENCES:\n<Picture 1> is the picture to change.";
}

/** Edit: the picture changed as the words say. Returns a Blob. */
export async function quickEdit(t, src, image, change, say) {
  const [w, h] = sizeFor(image.naturalWidth, image.naturalHeight);
  const { blob } = await t.frame.picture(editWords(change), "h3", [{ url: src, name: "the picture", kind: "pasted" }], w, h, t, say);
  return blob;
}

/** New: a fresh picture from the words, drawn as a reference of `kind` is. Returns a Blob. */
export async function redraw(t, kind, looks, image, say) {
  const [w, h] = sizeFor(image.naturalWidth, image.naturalHeight);
  const { blob } = await t.frame.picture(wordsFor(kind, looks), "h3", [], w, h, t, say);
  return blob;
}

/** Crop: the part of the picture inside `box` (fractions of the picture). Returns a PNG Blob. */
export function cropBlob(image, box) {
  const W = image.naturalWidth, H = image.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(box.w * W));
  canvas.height = Math.max(1, Math.round(box.h * H));
  canvas.getContext("2d").drawImage(image, Math.round(box.x * W), Math.round(box.y * H), canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  return new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error("The crop could not be made."))), "image/png"));
}

/** The prompt field with Edit and New, which show once it has words. */
export function promptRow(busy, onEdit, onNew) {
  const row = document.createElement("div");
  row.className = "cf-viewer-prompt";
  const input = document.createElement("input");
  input.placeholder = "Describe a change, or a new picture";
  input.disabled = Boolean(busy);
  const edit = document.createElement("button");
  edit.className = "primary";
  edit.textContent = "Edit";
  edit.title = "Change this picture as the words say, and keep it";
  const fresh = document.createElement("button");
  fresh.className = "quiet";
  fresh.textContent = "New";
  fresh.title = "Draw a new picture from the words, in place of this one";
  const shown = () => { edit.hidden = fresh.hidden = !input.value.trim(); };
  shown();
  input.addEventListener("input", shown);
  input.addEventListener("keydown", (event) => { if (event.key === "Enter" && input.value.trim()) onEdit(input.value.trim()); });
  edit.addEventListener("click", () => onEdit(input.value.trim()));
  fresh.addEventListener("click", () => onNew(input.value.trim()));
  row.append(input, edit, fresh);
  return row;
}

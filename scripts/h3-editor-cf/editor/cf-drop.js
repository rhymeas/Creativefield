// CreativeField: drag and drop files into the Film Studio (user 2026-11-26).
//
//   On the Clips list      videos become footage clips at the end of the cut, pictures become references.
//   On the timeline        a video lands where it is dropped; dropped on a clip it replaces that clip in the cut
//                          (the old clip stays in Clips, undo puts it back); pictures dropped on a clip become that
//                          clip's references, elsewhere the project's.
// Uploading goes through the editor's own import (POST /project/<name>/import) and the references panel (t.refs, the
// same cf-refs.js module instance editor.js imports, so its sorting state is shared).

const isVideo = (f) => /^video\//.test(f.type) || /\.(mp4|mov|webm|mkv|m4v)$/i.test(f.name);
import { isPicture } from "./cf-paste.js";   // PNG, JPEG or WebP, and not empty
const hasFiles = (event) => [...(event.dataTransfer?.items || [])].some((row) => row.kind === "file");

async function importVideo(t, file, fields = {}) {
  const form = new FormData();
  form.append("file", file);
  form.append("client", t.clientId);
  for (const [key, value] of Object.entries(fields)) form.append(key, String(value));
  const bin = t.selectedBin();
  if (bin && fields.place !== false) form.append("bin", bin.id);
  await t.flush();
  return t.api("/project/" + t.state.folder + "/import", { method: "POST", body: form });
}

async function importAll(t, videos, start = null) {
  for (const file of videos) {
    t.toast("Importing " + file.name);
    try {
      const result = await importVideo(t, file, start === null ? {} : { start });
      if (!t.unsaved()) t.adopt(result.project);
      t.selectClip(result.clip, result.item);
      t.toast(file.name + " is on the timeline.");
      if (start !== null) start += result.frames;   // several videos sit one after another
    } catch (error) {
      t.toast(file.name + ": " + error.message, true);
    }
  }
}

// The clip under the dropped video leaves the cut for the video, at the same place and length (or shorter footage).
async function replaceItem(t, itemId, file) {
  t.toast("Importing " + file.name);
  try {
    const result = await importVideo(t, file, { place: false });
    if (!t.unsaved()) t.adopt(result.project);
    const item = (t.state.project.timeline || []).find((i) => i.id === itemId);
    if (!item) return;
    const before = t.clipOf(item.clip)?.name || "the clip";
    t.checkpoint();
    const length = item.out - item.in;
    item.clip = result.clip;
    item.in = 0;
    item.out = Math.min(result.frames, length);
    t.save();
    t.renderAll();
    t.toast(file.name + " replaces " + before + " in the cut. " + before + " stays in Clips.", false, t.undoAction);
  } catch (error) {
    t.toast(file.name + ": " + error.message, true);
  }
}

function zone(element, onDrop, hot = (event) => element) {
  let lit = null;
  const light = (target) => {
    if (lit === target) return;
    lit?.classList.remove("drop-hot");
    lit = target;
    lit?.classList.add("drop-hot");
  };
  element.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    light(hot(event));
  });
  element.addEventListener("dragleave", (event) => {
    if (!element.contains(event.relatedTarget)) light(null);
  });
  element.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    light(null);
    onDrop(event, [...event.dataTransfer.files]);
  });
}

export function bind(get) {
  const clips = document.getElementById("clips");
  const content = document.getElementById("tlContent");
  if (clips && !clips.dataset.cfDrop) {
    clips.dataset.cfDrop = "1";
    zone(clips, (event, files) => {
      const t = get();
      const videos = files.filter(isVideo), pictures = files.filter(isPicture);
      if (!videos.length && !pictures.length) return t.toast("Drop videos or pictures (MP4, MOV, WebM, PNG, JPEG, WebP).", true);
      if (pictures.length) { t.checkpoint(); t.refs.addPictures(pictures, t); }
      if (videos.length) importAll(t, videos);
    });
  }
  if (content && !content.dataset.cfDrop) {
    content.dataset.cfDrop = "1";
    const blockAt = (event) => event.target.closest?.(".block[data-item]") || null;
    zone(content, (event, files) => {
      const t = get();
      const videos = files.filter(isVideo), pictures = files.filter(isPicture);
      if (!videos.length && !pictures.length) return t.toast("Drop videos or pictures (MP4, MOV, WebM, PNG, JPEG, WebP).", true);
      const block = blockAt(event);
      const item = block && (t.state.project.timeline || []).find((i) => i.id === block.dataset.item);
      if (item) {
        if (videos.length) replaceItem(t, item.id, videos[0]);
        if (pictures.length) { t.checkpoint(); t.refs.addPictures(pictures, t, t.clipOf(item.clip)); }
        return;
      }
      if (pictures.length) { t.checkpoint(); t.refs.addPictures(pictures, t); }
      const box = content.getBoundingClientRect();
      if (videos.length) importAll(t, videos, Math.max(0, Math.round((event.clientX - box.left) / t.state.zoom)));
    }, (event) => blockAt(event) || content);
  }
}

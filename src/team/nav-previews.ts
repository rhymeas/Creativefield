/*
 * Hover previews of the top bar (DS rule 87, HoverPreview): what a menu point opens, as a short silent clip under the
 * mouse. Keys are the top bar hrefs (scripts/record-nav-previews.mjs): 3D as a model turning in the app's viewer
 * (a clean Hunyuan3D chair textured, shaded, as edges and as normals for the 3D menu tiles), Video and Audio as a cut of
 * what they make. Screen recordings are out while they show an earlier interface; a point without a clip has no preview.
 */
import type {HoverPreviewItem} from "../ds";

const N="/examples/nav/";
export const NAV_PREVIEWS:Record<string,HoverPreviewItem>={
  "#video":{clip:`${N}video.mp4`,title:"Video",text:"Make a clip from words or a picture, change it, finish it."},
  "#3d":{clip:`${N}model3d.mp4`,title:"3D",text:"A model from a picture or a few words."},
  "#audio":{clip:`${N}audio.mp4`,title:"Audio",text:"Type the words, get a voice."},
};

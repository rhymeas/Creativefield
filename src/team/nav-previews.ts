/*
 * Hover previews of the top bar (DS rule 87, HoverPreview): what each mode and each menu point opens, as a short
 * silent clip under the mouse. Keys are the mode ids (ModeSwitch) and the top bar hrefs. Each clip shows the thing
 * itself, close up (scripts/record-nav-previews.mjs): the modes and screens as recordings of the app, 3D as a model
 * turning in the app's viewer (a clean Hunyuan3D chair textured, shaded, as edges and as normals for the 3D menu tiles), Video and Audio as a cut of what they make.
 */
import type {HoverPreviewItem} from "../ds";

const N="/examples/nav/";
export const NAV_PREVIEWS:Record<string,HoverPreviewItem>={
  studio:{clip:`${N}studio.mp4`,title:"Studio",text:"Every tool on its own screen, from the Video, Image and 3D menus."},
  simple:{clip:`${N}simple.mp4`,title:"Simple",text:"Say what you want in a chat. It picks the tool."},
  canvas:{clip:`${N}canvas.mp4`,title:"Canvas",text:"Pictures and steps side by side on an endless board."},
  "#video":{clip:`${N}video.mp4`,title:"Video",text:"Make a clip from words or a picture, change it, finish it."},
  "#image":{clip:`${N}image.mp4`,title:"Image",text:"Make a picture from a few words, change it, turn it, relight it."},
  "#3d":{clip:`${N}model3d.mp4`,title:"3D",text:"A model from a picture or a few words."},
  "#audio":{clip:`${N}audio.mp4`,title:"Audio",text:"Type the words, get a voice and moving lips."},
  "#make":{clip:`${N}tools.mp4`,title:"All tools",text:"Every tool in one place."},
  "#catalogue":{clip:`${N}models.mp4`,title:"Models",text:"Every model on this computer and in Comfy Cloud, by kind."},
  "#nodes":{clip:`${N}nodes.mp4`,title:"Nodes",text:"The ComfyUI graph behind a tool, to change by hand."},
  "#library":{clip:`${N}library.mp4`,title:"Library",text:"Everything you made, in one place."},
};

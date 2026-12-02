import {JOURNAL_MEDIA,type JournalPost} from "./types";

const m = (file: string) => `${JOURNAL_MEDIA}/canvas-mode/${file}`;

/* Release notes for 0.4.8: Canvas mode, the material drop and the part selection it brought to FotoField and the Simple
   chat. Screens and clips are from the running studio; every picture on them was made in it. */
export const CANVAS_MODE: JournalPost = {
  slug: "canvas-mode",
  kind: "Release notes",
  date: "1 December 2026",
  title: "Canvas mode, and a material you drop on the part it belongs to",
  lead: "0.4.8 adds a third way to work: an infinite canvas where pictures, clips and 3D models sit next to the blocks that made them. Its most useful trick travelled to FotoField and the Simple chat as well: drag a material picture over an object, the part under the pointer lights up, let go, and only that part changes.",
  thumb: m("thumb.webp"),
  blocks: [
    {kind: "figure", wide: true, src: m("material-drop.webp"), video: m("material-drop.mp4"), film: true, alt: "A cognac leather swatch is dragged over a lounge chair: the shell, a leg and the cushion light up in turn; the cushion comes back in leather, then a brass swatch turns the frame to brass", caption: "Two drops on one chair, recorded in the app. The wait for the two edits is sped up 16 times."},
    {kind: "facts", items: [
      {value: "0 ms", label: "part under the pointer, once the picture is read"},
      {value: "1.5 s", label: "FotoField Quick select, every part at once"},
      {value: "3", label: "levels per point: detail, part, whole"},
      {value: "1 GPU", label: "local, no credits"},
    ]},

    {kind: "heading", text: "The material drop"},
    {kind: "figure", wide: true, src: m("before-after.webp"), alt: "The same lounge chair twice: a sage green fabric cushion on the left, a cognac leather cushion on the right; the oak shell and black legs unchanged", caption: "Before and after one drop. The shell, the legs, the light and the shadow are the picture's own."},
    {kind: "text", text: "When a picture lands on the board, SAM 3.1 reads it once and keeps a map of its parts, packed into a small picture of bits. Moving a material over it is then a lookup, not a model call, so the part under the pointer lights up as fast as the pointer moves. Rest for a moment and the worker answers with SAM's precise levels at that point; Tab or the wheel steps from a leg to the whole frame to the whole chair. Letting go sends a masked edit (Qwen Image 2.1) with the material as its reference and a mask grown just past the part's outline, so no rim of the old surface stays. A local vision model names the part and the material for the instruction. Drops queue, so you can keep dropping while the first one renders, and each result can be sent again with the texture finer or larger."},

    {kind: "heading", text: "FotoField and the Simple chat"},
    {kind: "figure", wide: true, src: m("fotofield.webp"), alt: "Three FotoField views of a chair: the cushion filled blue under the pointer, then a single thin leg filled blue, then the cushion with an animated selection outline", caption: "FotoField. The part under the pointer fills blue, even a thin leg; a click turns it into a selection."},
    {kind: "text", text: "FotoField's Quick select now reads the same part map: every part of the picture in about a second and a half, where it used to run one search per named thing. The part under the pointer fills in blue, as on the canvas, and a click makes it the selection with the usual moving outline. A material picture dropped on a part runs the same masked edit and lands as a new layer. In the Simple chat you can drop a material on any result; the edit becomes the next turn of the chat."},

    {kind: "heading", text: "What else is on the canvas"},
    {kind: "figure", wide: true, src: m("canvas.webp"), alt: "A canvas board: headphones, a chair, a sneaker sketch and a leather swatch on the left, wired into blocks that swap materials, render the sketch, seat the CreativeField character in the chair with the headphones, animate it and learn a brass lamp style", caption: "One board: a new headphone and chair design, materials swapped by name, a sketch rendered, the character combined with both and animated, a brass style learned from pictures."},
    {kind: "list", items: [
      "Blocks for Create, Modify, Variate, New view, Extract, Make 3D, Animate, Key frames, Style, Material swap, Render drawing and Try on. Wired pictures are @1 to @4 in a block's words; pressing again adds another take beside the others.",
      "Saved styles: select 2 to 30 pictures, save them as a style, and a Style block trains a small LoRA on them once. Later uses load it in about 10 seconds instead of training again.",
      "3D cards you can orbit, with camera presets, a turntable clip, and downloads as GLB, OBJ, STL or USDZ.",
      "Sections, post-it notes in five colours, free text (T), the dropper that copies a picture's style or colours onto another (Y), a … menu with its shortcuts, aspect ratios as shape tiles and sizes in K.",
    ]},
    {kind: "figure", src: m("combo.webp"), video: m("combo.mp4"), alt: "The CreativeField character, wearing the new headphones, leans back in the new lounge chair and nods to the music", caption: "The combination block's picture, animated on the board (HyperFlow H3, 5 seconds)."},

    {kind: "heading", text: "Modes one click away"},
    {kind: "figure", src: m("modes.webp"), alt: "The top bar: the project name, three small icons for Studio, Simple and Canvas, Run on, Jobs and the account button", caption: "Studio, Simple and Canvas sit in the top bar now. On a phone they are in the account menu."},
    {kind: "text", text: "The switch between Studio, Simple and Canvas moved from the account menu into the top bar, as three icons next to the project. The Studio's own free text box is gone; for asking in words there is the Simple chat, and for laying things out there is the canvas."},

    {kind: "heading", text: "Also in 0.4.8"},
    {kind: "list", items: [
      "Film Studio: retake only the range between In and Out; the new take is spliced back into the clip. A Motion aberration effect fringes only the fast-moving parts of a shot.",
      "Create Video: a Product commercial preset with a start and an end frame.",
    ]},

    {kind: "status",
      works: [
        "Material drops on the canvas, in FotoField and in the Simple chat, on the local worker.",
        "Part selection that finds every part at once and refines where the pointer rests.",
        "Styles that train once and are reused on any board.",
      ],
      open: [
        "Where SAM is unsure, a precise level can miss a joint or a highlight: the frame's middle leg kept a black bracket in the brass drop above, and a glazed teapot lost part of its bright side. Fixing that without merging neighbouring parts is next.",
        "Sketching on the board and uploading from a phone are not there yet.",
      ]},
    {kind: "links", items: [
      {label: "Open Canvas mode", href: "#canvas"},
      {label: "Open FotoField", href: "#imageedit/layers"},
      {label: "Open Simple mode", href: "#chat"},
    ]},
  ],
};

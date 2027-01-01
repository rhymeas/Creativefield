import {JOURNAL_MEDIA,type JournalPost} from "./types";

const m = (file: string) => `${JOURNAL_MEDIA}/views-frames-sound/${file}`;

/* Release notes for 0.4.9 (7 December 2026): New view, paused frames as inputs, instant placeholders, character sheets
   and location plates, FotoField transforms, the video quality ladder and Clip SFX. Every picture is from the running
   studio and was made in it. */
export const VIEWS_FRAMES_SOUND: JournalPost = {
  slug: "views-frames-sound",
  kind: "Release notes",
  date: "7 December 2026",
  title: "Four views in one press, a paused frame as your next input, and sound for any clip",
  lead: "0.4.9 is a day of making the canvas answer faster and do more with what is already on it: New view turns the camera round a product in four directions at once, a paused clip feeds its frame into any picture block, a placeholder appears the moment you press, and clips get their own sound effects, made on your own computer.",
  thumb: m("thumb.webp"),
  blocks: [
    // Source: the promo takes of 11 December 2026, project "Layers film": New view (MiniMax H3 Image, four runs, 151 s),
    // Modify on a paused frame (Ideogram 4.6 image edit, 28 s; paused at 2.99 s, once she sits back: halfway down her knees overlap and read as crossed legs) and Clip SFX (HunyuanVideo-Foley, 27 s), all local.
    {kind: "figure", wide: true, src: m("film.webp"), video: m("film.mp4"), film: true, alt: "The Views, frames and sound film: New view turns a picture of a woman in a yellow jacket into four views, front, side, back and the other side; her walk to an armchair is paused once she has sat down and Modify turns that frame into night with one table lamp on; Clip SFX gives the walk footsteps and a creaking chair, and the clip plays with its new sound", caption: "Three real runs on this computer, one after another. The waits are cut; their real times are in the film."},
    {kind: "figure", wide: true, src: m("views.webp"), alt: "A desk lamp with a felt shade and an orange base, shown five times: the original three-quarter view, then front, right side, back and back left", caption: "New view from one picture: front, right side, back and back left in one press (MiniMax H3 Image, 4 MP)."},
    {kind: "facts", items: [
      {value: "4", label: "views from one picture, in one press"},
      {value: "6 ms", label: "from a press to its placeholder"},
      {value: "48 kHz", label: "sound effects made from a clip, locally"},
      {value: "4", label: "video steps: Draft, 1080p, native 2K, 4K"},
    ]},

    {kind: "heading", text: "New view turns the camera"},
    {kind: "text", text: "The New view block now makes four different views by default: front, right side, back and left side. It tells MiniMax H3 Image to move the camera round the subject rather than to redraw it, so the lamp keeps its felt, its chain and its brass. Up to three more pictures of the same thing can be wired in as references for the sides the first picture does not show. From a clip it takes four moments across it and redraws each one sharp; from a 3D card it renders the card's angles and paints them to look like its picture. One view at a time is still there, as a choice on the card."},

    {kind: "heading", text: "A paused clip is a picture"},
    {kind: "figure", wide: true, src: m("clip-frame.webp"), alt: "A clip of a lighthouse on a rocky coast, paused part-way with its play button and timeline, wired into a Modify card that says make the red roof of the house blue; the result beside it shows the same frame with a blue roof", caption: "Paused part-way, wired into Modify: the run gets that frame, not the clip."},
    {kind: "text", text: "A 3D card already stood for the view you last turned it to. A clip now works the same way: pause it on any frame and every block that takes pictures (Modify, Style, Variate, Make 3D, Extract, Render drawing and the rest) takes that frame. The + menu of a clip offers them, the block's small input picture shows the paused frame, and the board remembers where the clip stopped, so it opens on that frame again tomorrow. Render this frame in high resolution redraws the paused frame as a large, sharp photograph beside the clip. Clips also got a small play button in their bottom-left corner while the pointer is on them; one press plays, and the timeline sits beside it."},

    {kind: "heading", text: "Something happens the moment you press"},
    {kind: "text", text: "Pressing Animate or Modify used to show nothing until every step before the run had finished: preparing pictures, a cut-out, the server accepting the job. That could be seconds. Now the placeholder appears 6 milliseconds after the press, in exactly the spot the result will land, and the real run takes it over without a jump. Two tabs open on one board no longer overwrite each other, a picture carried over a card shrinks onto its input while the card lights up, and Modify with two or more pictures runs on FLUX 3 Klein and gives the result the shape of the picture your words change: \"render @2 in the style of @1\" keeps @2's wide frame."},

    {kind: "heading", text: "Character sheets and location plates"},
    {kind: "figure", wide: true, src: m("sheet.webp"), alt: "A character sheet on a mid-grey backdrop: a close-up of a freckled woman with auburn hair in a yellow bomber jacket, the same woman full length from the front, and from the back", caption: "One character sheet template for the canvas, the Studio and the Film Studio: a face close-up, front and back on mid-grey."},
    {kind: "text", text: "Every place that makes a character sheet or a location plate now uses one template, so a sheet from the canvas, the Studio and the Film Studio look alike and the Film Studio checks each one before using it. When you ask for a sheet from a photo the app did not make, it asks first: redraw the person as a sheet, or keep your photo as it is on the grey backdrop."},
    {kind: "figure", wide: true, src: m("plate.webp"), alt: "A location plate: an empty examination room with teal walls seen through a dark doorway, a paper-covered couch, a stool and pale wooden cabinets under a fluorescent light", caption: "A location plate from the same template: the empty place, lit as it will be in the film."},

    {kind: "heading", text: "FotoField bends layers"},
    {kind: "figure", src: m("perspective.webp"), alt: "FotoField with a radio picture as a layer pulled into a trapezoid by its corners; the bar above reads Scale, Perspective, Warp, Drag a corner to set the perspective, Reset, Cancel and Apply", caption: "Perspective: drag a corner and the layer follows."},
    {kind: "list", items: [
      "Free transform has side handles that stretch one side; Shift on a corner frees the shape.",
      "Perspective pins the four corners; Warp bends the layer with a 4 × 4 grid. Both bend the layer's mask with it.",
      "A background colour layer with a colour picker in place, and a fill bucket.",
    ]},

    {kind: "heading", text: "Video: four steps of quality, and sound"},
    {kind: "figure", wide: true, src: m("ladder.webp"), alt: "The same frame twice: a woman with windblown hair hugging a small yellow robot at sunset; left labelled 1080p, a 2K redraw of the draft scaled down, 163 seconds; right labelled native 2K, drawn at 2048 by 1152, 181 seconds", caption: "1080p (the draft redrawn at 2K, then scaled down) beside native 2K."},
    {kind: "text", text: "Every video surface now starts on a quick Draft, and the same draft can be taken to 1080p, native 2K or 4K once you like it, so the motion you approved is the motion you get. Animate keeps the picture's format and turns the subject on a bare \"rotate\". Continue is called Extend video everywhere, because it adds the next seconds to a clip."},
    {kind: "text", text: "Clip SFX is new in the Audio studio and the Film Studio: it watches a clip and makes sound effects that land on its moments (footsteps, a door, rain), at 48 kHz, with HunyuanVideo-Foley by Tencent Hunyuan running on your own graphics card. In the Film Studio the sound lands on a free lane under its clip."},

    {kind: "heading", text: "Also in 0.4.9"},
    {kind: "list", items: [
      "From any preview in the Library, Open in Canvas or Open in chat jumps to the board or chat where that piece sits; the viewer's row holds Upscale, Edit, Download and Delete.",
      "3D cards are square and turn under the pointer; the full 3D viewer has camera and depth tools and can bake normal and shadow maps for low-poly models.",
      "Main buttons are the logo yellow. Jobs shows in the top bar only while something runs; History moved to the account menu.",
      "A job stuck on a graphics card that stopped answering is ended, the worker restarted and the job run once more by itself. CreativeField can be quit cleanly from the account menu.",
      "Qwen Image 2.1 is the default for camera angles.",
    ]},

    {kind: "status",
      works: [
        "New view, four views or one, from a picture, a clip or a 3D card.",
        "Paused frames as inputs for picture blocks, checked with a real Modify run.",
        "Placeholders at the press, character sheets and plates from one template, Clip SFX on the local worker.",
      ],
      open: [
        "Keyframes and Extract fed from a paused frame use the same path but have not had their own real run yet.",
        "Clip SFX is in the Audio studio and the Film Studio; the canvas does not offer it yet.",
        "pi-H3 text to video is not on the quality ladder yet; picture to video is.",
      ]},
  ],
};

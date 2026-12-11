import {JOURNAL_MEDIA,type JournalPost} from "./types";

const m = (file: string) => `${JOURNAL_MEDIA}/layers-and-materials/${file}`;

/* The 0.5.2 Canvas tour as a short film: every picture, material, model and clip in it was made in the app on
   11 December 2026, on this computer. Times are the real ones from those runs: drop 34 s, Decompose layers 9 s (its
   redrawn background 41 s), the mix 40 s (run e66f376a), Make 3D 140 s (run c6f49da8, TRELLIS.2) and the clip 58 s (run 7b76f3e3). */
export const LAYERS_AND_MATERIALS: JournalPost = {
  slug: "layers-and-materials",
  kind: "Release notes",
  date: "11 December 2026",
  title: "Point, drop, mix, move: the Canvas in 85 seconds",
  lead: "We made a short film of what the Canvas does in 0.5.2, with a sneaker, an armchair and a woman in a yellow jacket. Point at a part and it lights up. Drop a material on it, from faux fur to pink ponies. Keep your materials in a tray. Split a picture into layers, turn a chair into 3D, mix three pictures into one, and make it move. Everything you see was made in the app on one computer.",
  thumb: m("thumb.webp"),
  blocks: [
    {kind: "figure", wide: true, src: m("film.webp"), video: m("film.mp4"), film: true, alt: "The CreativeField Canvas film: quick select on a sneaker, a yellow corduroy material dropped on an armchair, the material tray folded and a new material saved, the chair swapped through ten materials, a studio picture split into a clean room and the woman, the woman, the pink pony chair and the room mixed into one picture, and that picture made into a short clip of her laughing", caption: "The film. The recordings are real; the waits are shortened and marked where they happen."},

    {kind: "facts", items: [
      {value: "34 s", label: "for a material drop on our test computer"},
      {value: "10", label: "materials on one chair, the camera never moving"},
      {value: "40 s", label: "to mix a person, a chair and a room into one picture"},
      {value: "58 s", label: "for a 3 second clip, made on the same computer"},
    ]},

    {kind: "heading", text: "Point at any part"},
    {kind: "text", text: "Pick quick select and move over a picture. The part under the pointer lights up in blue: the toe cap, the heel, the sole. A click selects only that part, never the whole shoe."},

    {kind: "heading", text: "Drop any material"},
    {kind: "text", text: "Your materials sit in a tray at the bottom of the board. Drag one onto a picture, and the part under it lights up with \"Drop on this part\". Let go, press Apply, and the new version lands beside the old one, so you can compare them. The material stops at the edge of its part: the wooden frame stays wood."},
    {kind: "figure", wide: true, src: m("swaps.webp"), alt: "The same armchair eleven times: the grey original, then yellow corduroy, denim, green velvet, black leather, terracotta bouclé, walnut, faux fur, gold armrests, pink pony print and pyjama stripes", caption: "One chair, ten drops, each made on the original picture on the same board."},

    {kind: "heading", text: "Keep your materials"},
    {kind: "text", text: "Click the tray's name to fold it away, click again to bring it back. Drag any picture from the board onto the tray, give it a name, and it becomes a material you can drop anywhere. Right-click a material to rename it or move it into a folder."},

    {kind: "heading", text: "Split it into layers"},
    {kind: "text", text: "Decompose turns a picture into a clean background and the people and things in front of it, each on its own tile. The first layers arrive in seconds; the background is then redrawn where the person stood, and the tile updates by itself. Move the cutout and the room is still whole behind it."},
    {kind: "figure", src: m("layers.webp"), alt: "Left: the studio with the armchair and the olive tree, the woman removed. Right: the woman on her own, the background transparent", caption: "The two layers Decompose made from the studio picture: the clean plate and the foreground cutout."},

    {kind: "heading", text: "Mix anything"},
    {kind: "text", text: "Wire up to four pictures into one Modify block and say what you want: \"@1 sits in the armchair from @2, in the room of @3\". The person, the product and the place come together in one picture, and each keeps its look: her freckles and jacket, the pony fabric, the concrete room."},
    {kind: "figure", src: m("mix.webp"), alt: "The woman in the yellow bomber jacket sitting in the armchair with the pink pony seat, in the concrete room with the olive tree", caption: "Her, the pink pony chair and the room, mixed by one Modify block in 40 seconds."},

    {kind: "heading", text: "Make it 3D, make it move"},
    {kind: "text", text: "Make 3D turns the subject of a picture into a coloured 3D model you can turn on the board. Animate makes any picture into a short clip: the one at the end of the film took 58 seconds for three seconds of video, on the same computer, with no cloud."},

    {kind: "heading", text: "Nothing to set up"},
    {kind: "text", text: "The part finder, the object remover and five other helpers run inside the engine. Each one now installs itself the first time a tool needs it. You never see a folder."},

    {kind: "list", items: [
      "Two materials on one picture in one go do not work yet: drop the second one on the first result.",
      "A faint trace can stay where a person stood in a clean plate. We are testing a better redraw for that.",
      "Thin parts like an armrest are easy to miss with the pointer: zoom in a little before you let go.",
    ]},

    {kind: "links", items: [
      {label: "Open the Canvas", href: "#canvas"},
    ]},
  ],
};

import {fieldNote} from "./field-note";

export default fieldNote({
  slug: "layers-first",
  kind: "Guide",
  title: "Move a subject before the background is finished",
  lead: "Decompose can give you a cutout and a first background while the slower cleanup is still running. Here is how to check the edges and the space behind it.",
  alt: "A sneaker selection and a separated portrait show the difference between selecting one part and splitting a scene.",
  caption: "The recording comes from Canvas. The same layer tools also support FotoField. Waiting time is shortened.",
  blocks: [
    {kind: "heading",text: "Pick a part or split the scene"},
    {kind: "text",text: "For a material change, draw a loose box around the object, even starting outside the image. Quick select uses visible content. Check that the outline stops at the seam before dropping a material. Collapse the material tray by its name when you need the space back."},
    {kind: "heading",text: "Move the cutout aside"},
    {kind: "text",text: "To rearrange a scene, choose Decompose. The first pass gives you a foreground with a soft edge and an initial fill. A more detailed background can follow. Work hidden behind other layers can wait until you uncover it. In FotoField, Modify can also remove a selection without creating a new document."},
    {kind: "heading",text: "What the stopwatch measured"},
    {kind: "text",text: "One warm Canvas test reached the first result in 3.7 seconds, down from roughly 7 to 13 seconds during earlier iterations. A cold run took 4.2 seconds. Those times end when the first layers appear. Move a large product aside and inspect its old silhouette, because a faint trace can remain."},
    {kind: "links",items: [{href: "#home/journal/layers-and-materials",label: "See the full material and layer demonstration"},{href: "#home/journal/a-frame-to-keep",label: "Choose the right frame before you change the light"}]},
  ],
});

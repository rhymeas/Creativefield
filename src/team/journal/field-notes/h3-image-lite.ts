import {fieldNote} from "./field-note";

export default fieldNote({
  slug: "h3-image-lite",
  kind: "Case study",
  title: "The paper bag test for H3 Image Lite",
  lead: "Ask for a portrait, a yellow jacket and two exact words. Then check the paper bag and the face separately.",
  alt: "A portrait shows a woman holding a bag printed with the words MORNING BREAD. A close-up makes the lettering readable.",
  caption: "One recorded 8 MP result. The white border was present in the output. The close-up is a crop.",
  blocks: [
    {kind: "heading",text: "Read the small print"},
    {kind: "text",text: "The bag says MORNING BREAD as requested. The freckles are faint, and the print-like border was unexpected. An image can get the lettering right and still need a second look as a portrait. This run used a 2496 × 3360 frame and took 37 seconds end to end on the test machine."},
    {kind: "quote",label: "Try this prompt",text: "Portrait of a woman in a yellow jacket, faint freckles, holding a paper bag printed “MORNING BREAD” in two lines."},
    {kind: "heading",text: "Two ways to make H3 smaller"},
    {kind: "text",text: "The standard image route can load a four-bit picture network while keeping the full text reader. Lite goes further. Its picture network drops eight blocks and uses three-bit weights, and the prompt goes to a trained reader of about 3.2 GB. Those figures describe different parts of the workflow."},
    {kind: "heading",text: "When to choose another route"},
    {kind: "text",text: "Use a reference-capable workflow if you need an exact starting picture. Lite is for words alone. It also skips the standard eye redraw because that pass can bring in the full reader and a second picture model. Check small faces at the final display size."},
    {kind: "links",items: [{href: "#home/journal/words-to-video",label: "Follow the same reader into video"}]},
  ],
});

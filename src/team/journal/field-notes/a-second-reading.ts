import {fieldNote} from "./field-note";

export default fieldNote({
  slug: "a-second-reading",
  kind: "Case study",
  title: "Why a second prompt can start faster",
  lead: "Change the seed but keep the same words. The studio may be able to reuse the reading step while drawing a completely new picture.",
  alt: "A prompt is read once and its result is stored. The second pass finds the match and draws again.",
  caption: "The timing comes from an H3 Image repeat test on one computer. The fisherman is an illustration from the video example.",
  blocks: [
    {kind: "heading",text: "What the cache remembers"},
    {kind: "text",text: "A reader turns your words into numbers the image or video model can use. The cache saves that intermediate result. A matching prompt can reuse it after the model changes or the worker restarts. You still get a new drawing when you change the seed that controls the picture."},
    {kind: "heading",text: "Why identical words can miss"},
    {kind: "text",text: "Changing the reader, its weights, a model patch or the input tokens can change what the words mean to the next step. Those changes need separate entries. A writer that invents fresh words is a different job. Its output cannot be assumed to repeat."},
    {kind: "heading",text: "One comparison worth repeating"},
    {kind: "text",text: "A repeated H3 Image prompt took 15 seconds in a test where a normal run took about 28 seconds. H3 Lite took 9.5 seconds on a repeat compared with 16 to 17 seconds before. The same strategy made little difference to one video run. Loading another large model early actually slowed a cold test, so that experiment was removed."},
    {kind: "links",items: [{href: "#home/journal/after-the-edit",label: "See what leaves memory after an edit"}]},
  ],
});

import {fieldNote} from "./field-note";

export default fieldNote({
  slug: "canvas-in-four-k",
  kind: "Guide",
  title: "One lamp, four angles and a decision about 4K",
  lead: "Start with a single desk lamp. See how to compare four views on Canvas and decide when a larger image is worth the wait.",
  alt: "A lamp turns from a three-quarter view to front, side and back views. A line marks the detail to inspect.",
  caption: "These four lamp views were made at 4 MP. The 4K scene explains the separate resolution control.",
  blocks: [
    {kind: "heading",text: "Start small enough to change your mind"},
    {kind: "text",text: "Put a product picture on Canvas. Open New view on the card and choose a model that supports the job. Start at the usual size. Keep the original beside the results so you can spot a switch that has moved to the wrong side or a cable that disappears behind the base."},
    {kind: "quote",label: "Try this prompt",text: "Show the same desk lamp from directly behind. Keep the orange base, brass stem and felt shade. Use the same white background."},
    {kind: "heading",text: "The camera moved. Did the object change?"},
    {kind: "text",text: "In the lamp example, follow the pull chain from the underside of the shade. The back view should hide parts of the fixture. A new chain or a change in the base is a reason to try another angle. These are independently drawn views, so they can disagree."},
    {kind: "heading",text: "When to choose 4K"},
    {kind: "text",text: "Pick the composition first. When a supported Ideogram 4.6 workflow is set to 4K, it can draw at that resolution directly. Other workflows can finish with an upscale. The size describes the output. How the image gets there depends on the workflow."},
    {kind: "links",items: [{href: "#home/journal/views-frames-sound",label: "Watch the original angle and sound demo"},{href: "#home/journal/layers-first",label: "Move a subject before the background is finished"}]},
  ],
});

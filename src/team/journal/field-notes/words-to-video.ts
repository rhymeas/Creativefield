import {fieldNote} from "./field-note";

export default fieldNote({
  slug: "words-to-video",
  kind: "Case study",
  title: "Can a short film start with words alone?",
  lead: "A fisherman, a rope and a misty pier show where a smaller video reader fits and when a reference frame changes the job.",
  alt: "A frame from a fisherman clip is paired with diagrams for text-only and picture-guided video.",
  caption: "Only one frame from the two-second run is shown here. It cannot demonstrate motion quality.",
  blocks: [
    {kind: "heading",text: "Describe one visible movement"},
    {kind: "text",text: "Start with a simple action. A fisherman pulls one length of rope toward him. Keep the camera fixed. If the hands change direction, a moving camera can make it much harder to see what went wrong."},
    {kind: "quote",label: "Try this prompt",text: "At dawn on a misty pier, a fisherman hauls a wet rope hand over hand. Locked camera. Keep the far shore still."},
    {kind: "heading",text: "Choose the reader by the input"},
    {kind: "text",text: "The text-only pi-H3 Lite workflow uses the same trained reader as H3 Image Lite. It sends the words to a video model that makes a new clip. A starting frame, an ending frame or an identity reference needs a different route that can read pictures too."},
    {kind: "heading",text: "Read the timing carefully"},
    {kind: "text",text: "The recorded 1024 × 576 run used seed 20261031. The graph took 31.7 seconds from a cold start and the app took 38 seconds overall. Shorter warm comparisons do not predict a cold run. Review the entire clip for hand motion and rope continuity before using it in a cut."},
    {kind: "links",items: [{href: "#home/journal/create-video",label: "Choose a starting picture or work from text"},{href: "#home/journal/a-second-reading",label: "Why a second prompt can start faster"}]},
  ],
});

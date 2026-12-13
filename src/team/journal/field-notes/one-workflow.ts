import {fieldNote} from "./field-note";

export default fieldNote({
  slug: "one-workflow",
  kind: "Case study",
  title: "How one reader can serve a portrait and a film",
  lead: "The output changes from a paper bag to a fishing pier. The rule about which model reads the prompt can stay the same.",
  alt: "The portrait and the pier appear side by side. A diagram follows the same reader through two graph checks.",
  caption: "These are results from two separate workflows. The connection diagram explains the check they share.",
  blocks: [
    {kind: "heading",text: "Begin with what a tool accepts"},
    {kind: "text",text: "A text-only reader can turn words into instructions for either a picture or a clip. It cannot inspect a reference photo. Each workflow describes its required files, inputs and connections so a workspace can ask for the right kind of tool."},
    {kind: "heading",text: "Check the plan and the actual job"},
    {kind: "text",text: "The first check looks at the saved workflow. A second check runs after the app has filled in the inputs and assembled the job. Both check that the reader has the files it needs and sends its output to the intended step. A separate review still decides which operations can run."},
    {kind: "heading",text: "Carry the rule through the finish"},
    {kind: "text",text: "A small reader saves little if an automatic eye correction quietly loads a larger model afterward. A workflow that restricts itself to the original graph rejects that extra pass. Other workflows can still request it. For the next reader, the developer describes its connections in one place and checks the resulting picture or film on the intended hardware."},
    {kind: "links",items: [{href: "#home/journal/own-add-ons",label: "See how the app installs its own tools"},{href: "#home/journal/h3-image-lite",label: "Inspect the portrait"},{href: "#home/journal/words-to-video",label: "Inspect the video example"},{href: "#home/journal/canvas-in-four-k",label: "One lamp, four angles and a decision about 4K"}]},
  ],
});

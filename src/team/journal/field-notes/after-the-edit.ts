import {fieldNote} from "./field-note";

export default fieldNote({
  slug: "after-the-edit",
  kind: "Case study",
  title: "What stays in memory after you close an edit?",
  lead: "A mask worker, a downloaded 3D file and an idle image model have different jobs. We measured when the first one left and set limits for the others.",
  alt: "One hundred mask maps fill a grid. A timer illustrates a minute of inactivity, followed by a new request.",
  caption: "The timer compresses one minute. The worker check used a real browser, synthetic masks and disabled graphics acceleration.",
  blocks: [
    {kind: "heading",text: "A minute of quiet"},
    {kind: "text",text: "One browser worker handled 100 masks at 512 × 512 pixels. It closed after 60.006 seconds without a request. Two more maps started a fresh worker. A separate five-second limit covers a request that stops answering, so the next request can recover."},
    {kind: "heading",text: "The 96 MiB limit"},
    {kind: "text",text: "The browser can keep up to eight downloaded 3D files, with a combined 96 MiB limit for validated bytes. Open scenes, textures and downloads in progress have separate lifetimes. Closing a preview releases the resources it owns. The shared snapshot renderer can retire after 30 idle seconds."},
    {kind: "heading",text: "Why a warm model can still be useful"},
    {kind: "text",text: "A ready model can make the next job faster. A model left halfway through a failed transfer cannot. The worker changes release those abandoned references, and the prompt cache checks a saved file on the CPU. The browser test measured worker lifetime. We have not measured a reduction in graphics memory for these changes on a live device."},
    {kind: "links",items: [{href: "#home/journal/a-second-reading",label: "Read about the prompt cache"},{href: "#home/journal/opening-the-studio",label: "What loads when you open the web studio?"}]},
  ],
});

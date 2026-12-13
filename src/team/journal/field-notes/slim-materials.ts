import {fieldNote} from "./field-note";

export default fieldNote({
  slug: "slim-materials",
  kind: "Case study",
  title: "How well does moss hold the shape of headphones?",
  lead: "We changed one material at a time with CreativeField Slim for Ideogram 4.6. The headband and the shadow tell you more than the texture alone.",
  alt: "Moss and knit wrap around headphones. A mug repeats the material study with fur and glass.",
  caption: "The images are actual Slim edits. The weight comparison refers to loaded model data in this study.",
  blocks: [
    {kind: "heading",text: "Pick two details that must stay"},
    {kind: "text",text: "Keep the curve of the headband and the gap between the ear pads. If those drift, a convincing texture can still be a poor product edit. For the mug, check the opening in the handle and the contact shadow under the base."},
    {kind: "quote",label: "Try this prompt",text: "Cover the white headphone cushions and headband in moss. Keep the metal fittings, oak desk, lens angle and window light."},
    {kind: "heading",text: "What became smaller"},
    {kind: "text",text: "The picture network uses three bits per stored weight and the text model uses four. In our setup, Slim loaded about 10 GB of model data compared with 19 GB for the full version. The smaller files are built once from existing source files. That first conversion adds time."},
    {kind: "heading",text: "How we compared the results"},
    {kind: "text",text: "We compared 239 prompts and 165 edits. The study found no clear overall difference on those tests. A particular logo, reflection or piece of lettering can still fail. Keep a full-size crop of the detail you care about and make the decision there."},
    {kind: "links",items: [{href: "#home/journal/ideogram-light",label: "Read the study and see the comparison sheets"},{href: "#home/journal/fibo-on-canvas",label: "A copper speaker without a new room"}]},
  ],
});

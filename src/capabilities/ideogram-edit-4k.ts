/* Ideogram 4.6 Slim edit at 4K (user 2026-12-17, a pencil sketch with "imagine this as a realistic fashion jacket"):
   the edit model follows a big change only near its own size. Same seed, the sketch at 1 MP became a velvet jacket,
   at 2 MP half of it stayed pencil, from 3 MP on (4 MP with any reference size, step count or noise schedule) it
   copied the pencil lines. So the 4K choice edits at 1 MP and enlarges the result instead of editing at 4 MP:

     1 MP edit -> RelayVSR x2 (about 4 MP) -> snapback against the 4 MP source (pixels the words did not change come
     back sharp) -> RelayVSR x2 (about 16 MP) -> 12.6 MP.

   Runs after the Format step (edit-size.ts): with "Same as Picture 1" the draw follows the source's shape; with another
   Format the ResolutionSelector ("80") draws that shape at 1 MP and there is no snapback (the source no longer lines
   up). Node ids are ideogram46-slim-edit's template: 54 source at 4 MP, 59 reference latent, 13 sampler, 14 decode,
   15 schedule, 61 snapback, 100/101 RelayVSR loaders, 102-107 the first enlargement, 108 the 12.6 MP scale. */
import type {ApiGraph} from "../workflow/build";
import type {GraphBuilderContext} from "./graph-builders";

export const IDEOGRAM_EDIT_4K_DRAW_MEGAPIXELS = 1;

const enlarge = (graph: ApiGraph, ids: string[], image: [string, number]) => {
  const [cond, zero, sample, decode, twice, colour] = ids;
  graph[cond] = {class_type: "RelayVSRConditioning", inputs: {model: ["100", 0], images: image}};
  graph[zero] = {class_type: "ConditioningZeroOut", inputs: {conditioning: [cond, 0]}};
  graph[sample] = {class_type: "KSampler", inputs: {...graph["104"].inputs, positive: [cond, 0], negative: [zero, 0], latent_image: [cond, 1]}};
  graph[decode] = {class_type: "VSRDecode", inputs: {...graph["105"].inputs, samples: [sample, 0], images: image}};
  graph[twice] = {class_type: "ResizeImageMaskNode", inputs: {...graph["106"].inputs, input: image}};
  graph[colour] = {class_type: "SeedVR2PostProcessing", inputs: {...graph["107"].inputs, images: [decode, 0], original_resized_images: [twice, 0]}};
  return [colour, 0] as [string, number];
};

export function ideogramEdit4k(graph: ApiGraph, {values}: GraphBuilderContext): ApiGraph {
  if (Number(values.megapixels) !== 12 || !graph["108"] || !graph["13"] || !graph["59"]) return graph;
  // Keep the submitted prompt intact. A singular sketch-to-product request can
  // otherwise be interpreted as a comparison sheet on a wide canvas.
  const text = graph["9"]?.inputs.text;
  if (typeof text === "string" && !Object.keys(graph["59"].inputs).some(k => /^images[.]image[1-9]/.test(k)) &&
      /\b(?:imagine this as a (?:photo)?realistic|(?:sketch|drawing|zeichnung|skizze)\b.*(?:product photo|produktfoto))/is.test(text) &&
      /\b(?:studio product|product photo|fashion (?:jacket|garment|coat|dress)|produktfoto\w*)\b/i.test(text) &&
      !/\b(?:two|three|four|front and back|drei|vier|both|pair|multiple|several|views|set|zwei|beide|mehrere|ansichten|text on|lettering|logo|black and white|monochrome|schwarzweiss|no|not|nicht|kein\w*)\b|schwarzwei\u00df|\d/i.test(text)) {
    graph["9"].inputs.text = text + " Show exactly one physical product centered in the frame, with empty space on either side. Make a full-color studio product photograph of the referenced design. Preserve the silhouette and construction. Replace drawn lines with realistic materials, fine texture, natural lighting and soft shadows.";
  }
  /* The reference picture and the draw at 1 MP. */
  graph["121"] = {class_type: "ResizeImageMaskNode", inputs: {resize_type: "scale total pixels", "resize_type.megapixels": IDEOGRAM_EDIT_4K_DRAW_MEGAPIXELS, scale_method: "lanczos", input: ["54", 0]}};
  graph["122"] = {class_type: "ResizeImageMaskNode", inputs: {resize_type: "stretch to multiple", "resize_type.multiple": 32, scale_method: "lanczos", input: ["121", 0]}};
  graph["59"].inputs["images.image0"] = ["122", 0];
  const selector = Object.keys(graph).find((id) => graph[id].class_type === "ResolutionSelector");
  if (selector) graph[selector].inputs.megapixels = IDEOGRAM_EDIT_4K_DRAW_MEGAPIXELS;   // another Format: its empty latent at 1 MP
  else {
    graph["124"] = {class_type: "GetImageSize", inputs: {image: ["122", 0]}};
    graph["13"].inputs.latent_image = ["59", 2];
    graph["15"].inputs.width = ["124", 0];
    graph["15"].inputs.height = ["124", 1];
  }
  /* First enlargement of the raw edit, then the snapback at that size, then the second enlargement. */
  graph["102"].inputs.images = ["14", 0];
  graph["105"].inputs.images = ["14", 0];
  graph["106"].inputs.input = ["14", 0];
  let finished: [string, number] = ["107", 0];
  const snapback = graph["61"]?.class_type === "Ideogram46Snapback" ? graph["61"] : undefined;
  if (snapback) {
    graph["125"] = {class_type: "GetImageSize", inputs: {image: ["107", 0]}};
    graph["126"] = {class_type: "ImageScale", inputs: {upscale_method: "lanczos", width: ["125", 0], height: ["125", 1], crop: "disabled", image: ["54", 0]}};
    graph["127"] = {class_type: "Ideogram46Snapback", inputs: {...snapback.inputs, image: ["107", 0], reference: ["126", 0]}};
    delete graph["61"];
    finished = ["127", 0];
  }
  graph["108"].inputs.image = enlarge(graph, ["128", "129", "130", "131", "132", "133"], finished);
  graph["18"].inputs.images = ["108", 0];
  return graph;
}

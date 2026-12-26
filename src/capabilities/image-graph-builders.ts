/* Image-model graph steps, one builder each ( step 1b, the pattern for pictures). An image manifest
   names its builder in `graphBuilder`; compile.ts runs it through graph-builders.ts without knowing the model. Each
   builder carries exactly the steps compile.ts ran by pack id before, so compiled graphs stay the same. Node ids are the
   ones of the template the builder belongs to. */
import type {ApiGraph} from "../workflow/build";
import type {GraphBuilderContext} from "./graph-builders";
import {subjectIndex} from "./prompt-subject";
import {mossCascade} from "./moss-cascade";
import {ideogramEdit4k} from "./ideogram-edit-4k";

type ImageGraphBuilder = (graph: ApiGraph, context: GraphBuilderContext) => ApiGraph;

/** Fibo edit: connected reference pictures go into the image batch ("26") so the VGL prompt enhancer inspects every
 *  picture beside the base one, and @Image mentions become <image_n> in the packed order (prompt node "13"). */
const imageTagReferences: ImageGraphBuilder = (graph, {invocation}) => {
  const refNodes = ["30", "31", "32"].filter((id) => !!graph[id]);
  refNodes.forEach((id, i) => {
    if (graph["26"]) graph["26"].inputs[`images.image${i + 1}`] = [id, 0];
  });
  const ports = ["source_image", "reference_image", "reference_image_2", "reference_image_3"];
  const packed = new Map<number, number>();
  let next = 1;
  ports.forEach((p, idx) => {
    if (invocation.inputs[p]) packed.set(idx + 1, next++);
  });
  if (graph["13"] && typeof graph["13"].inputs.value === "string") {
    graph["13"].inputs.value = graph["13"].inputs.value
      .replace(/(?<![A-Za-z0-9_])(?:@Image\s*|@)([1-4])\b/gi, (match, index) => {
        const pos = packed.get(Number(index));
        return pos ? `<image_${pos}>` : match;
      })
      .replace(/\bimage ([1-4])\b/g, "<image_$1>");
    // The caption writer can turn a directed material transfer into a description
    // of the donor alone. Only expand an unambiguous two-picture shorthand.
    const transfer = String(graph["13"].inputs.value).trim().match(
      /^apply\s+(?:(?:this|the)\s+)?(<image_[12]>)(?:'s)?\s+(?:look\s+(?:and|&)\s+material|material\s+(?:and|&)\s+look)\s+(?:to|onto)\s+(<image_[12]>)[.!]?$/i,
    );
    if (transfer && packed.size === 2 && transfer[1] !== transfer[2] && graph["15"]?.inputs.switch === true) {
      const [, donor, target] = transfer;
      graph["13"].inputs.value = `Render a single finished product from ${target}. Preserve its exact silhouette, construction, proportions, seams, closures and viewing angle. Use ${donor} only for the surface appearance, color and material. Show only the finished product, centered on a plain background, in one view.`;
      graph["15"].inputs.switch = false;
    }
  }
  return graph;
};

/** FLUX Klein edit: the attached references are packed after the source (slots in the UI can have gaps), @Image
 *  mentions become "image n" in that order, and the empty canvas takes the size of the picture the words change,
 *  scaled like picture 1 (prompt-subject.ts). */
const packedImageReferences: ImageGraphBuilder = (graph, {invocation}) => {
  const refs = ["reference_image", "reference_image_2", "reference_image_3"].map((port,i) => ({file:invocation.inputs[port],id:`cf-ref-${i+1}`})).filter(ref=>!!ref.file);
  const imageNumbers=new Map<number,number>([[1,1]]);
  for(let i=0;i<refs.length;i++) imageNumbers.set(Number(refs[i].id.slice(-1))+1,i+2);
  const subject=subjectIndex(String(graph["28"].inputs.value),4),frameRef=subject>0&&refs.find(ref=>ref.id===`cf-ref-${subject}`);
  if(frameRef){
    graph["cf-frame-scale"]={...graph["145:138"],inputs:{...graph["145:138"].inputs,image:[frameRef.id,0]}};
    graph["cf-frame-size"]={class_type:"GetImageSize",inputs:{image:["cf-frame-scale",0]}};
    graph["145:143"].inputs.on_true=["cf-frame-size",0];graph["145:144"].inputs.on_true=["cf-frame-size",1];
  }
  graph["28"].inputs.value=String(graph["28"].inputs.value).replace(/(?<![A-Za-z0-9_])(?:@Image\s*|@)(\d{1,2})\b/gi,(match,number:string)=>{
    const position=imageNumbers.get(Number(number));
    return position===undefined?match:`image ${position}`;
  });
  for (let i=1;i<=3;i++) if (!refs.some(ref=>ref.id===`cf-ref-${i}`)) delete graph[`cf-ref-${i}`];
  for (let i=0;i<3;i++) {
    const id=refs[i]?.id;
    if (refs[i]) {
      graph["128:136"].inputs[`images.image${i+1}`]=[id!,0];
      graph["127:146"].inputs[`images.image${i+1}`]=[id!,0];
    }
  }
  return graph;
};

/**
 * Low-res inputs (< 0.75 MP or > 2.6x linear upscale) lose identity and stay blurry if initialized from an encoded
 * pixel-upscaled latent; rebuild into U3 (6-step ref-anchored H3 restore), with Stage 2 hires finish above 4.5 MP.
 * This builder owns the pack's finish: compile.ts skips the generic H3 hires finish for it (replacesH3HiresFinish).
 */
const h3LowResRestore: ImageGraphBuilder = (graph, {manifest, invocation, values}) => {
  const sourceSize = invocation.sourceSize;
  const cond = graph["7"];
  if (!cond || cond.class_type !== "MiniMaxH3ImageConditioning") return graph;
  const targetW = Number(cond.inputs.width), targetH = Number(cond.inputs.height);
  if (!(targetW > 0) || !(targetH > 0)) return graph;
  if (!sourceSize || !(sourceSize.width > 0) || !(sourceSize.height > 0)) return graph;

  const sigmasControl = manifest.controls?.find(c => c.id === "sigmas");
  const defaultSigmas = String(sigmasControl?.default ?? "");
  if (typeof values.sigmas === "string" && values.sigmas !== defaultSigmas) return graph;

  const sourceMp = (sourceSize.width * sourceSize.height) / (1024 * 1024);
  const scaleFactor = Math.sqrt((targetW * targetH) / (sourceSize.width * sourceSize.height));
  if (sourceMp >= 0.75 && scaleFactor <= 2.6) return graph;

  const megapixels = Number(values.megapixels ?? manifest.controls?.find(c => c.id === "megapixels")?.default ?? 4);
  const twoStage = Number.isFinite(megapixels) && megapixels > 4.5;
  const stageScale = twoStage ? Math.sqrt((4 * 1024 * 1024) / (targetW * targetH)) : 1;
  const s1W = twoStage ? Math.max(64, Math.round((targetW * stageScale) / 32) * 32) : targetW;
  const s1H = twoStage ? Math.max(64, Math.round((targetH * stageScale) / 32) * 32) : targetH;
  const seed = Number(graph["11"]?.inputs?.noise_seed ?? 42);
  const prompt = String(cond.inputs.prompt ?? "");

  cond.inputs.width = s1W;
  cond.inputs.height = s1H;

  graph["restore:noise"] = { class_type: "RandomNoise", inputs: { noise_seed: seed } };
  graph["restore:guider"] = { class_type: "BasicGuider", inputs: { model: ["2", 0], conditioning: ["7", 0] } };
  graph["restore:euler"] = { class_type: "KSamplerSelect", inputs: { sampler_name: "euler_ancestral" } };
  graph["restore:sigmas1"] = { class_type: "ManualSigmas", inputs: { sigmas: "1, 0.9675236940383911, 0.8875485062599182" } };
  graph["restore:pass1"] = {
    class_type: "SamplerCustomAdvanced",
    inputs: {
      noise: ["restore:noise", 0],
      guider: ["restore:guider", 0],
      sampler: ["restore:euler", 0],
      sigmas: ["restore:sigmas1", 0],
      latent_image: ["7", 1],
    },
  };
  graph["9"].inputs.sigmas = "0.8875485062599182, 0.75, 0.5327739119529724, 0.23200887441635132, 0";
  graph["11"].inputs.add_noise = false;
  graph["11"].inputs.latent_image = ["restore:pass1", 0];

  if (!twoStage) {
    delete graph["5"];
    delete graph["6"];
    return graph;
  }

  graph["restore:decode"] = { class_type: "VAEDecode", inputs: { samples: ["11", 0], vae: ["4", 0] } };
  graph["5"].inputs.image = ["restore:decode", 0];
  graph["5"].inputs.width = targetW;
  graph["5"].inputs.height = targetH;
  graph["hires:cond"] = {
    class_type: "MiniMaxH3ImageConditioning",
    inputs: { clip: ["3", 0], prompt, width: targetW, height: targetH },
  };
  graph["hires:neg"] = { class_type: "ConditioningZeroOut", inputs: { conditioning: ["hires:cond", 0] } };
  graph["hires:sigmas"] = { class_type: "ManualSigmas", inputs: { sigmas: "0.36, 0.16, 0" } };
  graph["hires:sampler"] = {
    class_type: "SamplerCustom",
    inputs: {
      model: ["2", 0],
      add_noise: true,
      noise_seed: seed,
      cfg: 1,
      positive: ["hires:cond", 0],
      negative: ["hires:neg", 0],
      sampler: ["10", 0],
      sigmas: ["hires:sigmas", 0],
      latent_image: ["6", 0],
    },
  };
  graph["12"].inputs.samples = ["hires:sampler", 0];
  return graph;
};

export const IMAGE_GRAPH_BUILDERS = {
  image_tag_references_v1: imageTagReferences,
  packed_image_references_v1: packedImageReferences,
  h3_low_res_restore_v1: h3LowResRestore,
  moss_cascade_v1: mossCascade,
  ideogram_edit_4k_v1: ideogramEdit4k,
} satisfies Record<string, ImageGraphBuilder>;

/** Builders that draw the pack's own finish, so the generic H3 hires finish (h3-image-mentions.ts) must not run. */
const OWN_H3_FINISH: ReadonlySet<string> = new Set<keyof typeof IMAGE_GRAPH_BUILDERS>(["h3_low_res_restore_v1"]);
export const replacesH3HiresFinish = (builder: string | undefined) => builder !== undefined && OWN_H3_FINISH.has(builder);

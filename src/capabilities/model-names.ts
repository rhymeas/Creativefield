/** One way to name a model everywhere (user direction 2026-12-04): a short, normal model name (shown with the design system's `ModelMark`),
 *  never a workflow title ("… text to image") or a file id ("flux3_klein_int8_t2i").
 *  Add a model here once; every picker, card and menu reads it through `modelName`. */

/** Known model names. Matching ignores case, spaces, dots, dashes and underscores, so "flux3_klein" is "FLUX 3 Klein". */
export const MODEL_NAMES = [
  "pi-H3 Lite", "MiniMax H3 Image Lite",
  "Bria Remove Background", "Bria Upscale", "Kling Lip Sync", "HyperFlow H3 Flash", "MiniMax H3 Image", "MiniMax H3",
  "FLUX 3 Klein", "FLUX 2 Pro", "Qwen Image 2.1", "Fibo 2.0", "Ideogram 4.6 Slim", "Ideogram 4.6", "pi-H3", "Wan 2.1 VACE 1.3B", "Wan 2.1 VACE", "Wan Animate 2",
  "SCAIL-2", "Real-ESRGAN", "FILM", "Seedance 2.5", "Kling", "Seedream 5.0 Pro", "Seedream 5.0 Lite", "Seedream 5.5",
  "GPT Image 2", "Nano Banana Pro", "Ming-Image 0.2 Design", "Ming-Image 0.2", "Z-Image Turbo", "TRELLIS.2", "SeedVR2",
  "ReCaVSR", "RelayVSR", "BiRefNet", "SAM 3.1",
];
const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const KNOWN = [...MODEL_NAMES].sort((a, b) => key(b).length - key(a).length).map((name) => ({name, key: key(name)}));
/** File-id words that say what a workflow does, not which model it is. */
const TASK_WORDS = new Set(["t2i", "i2i", "t2v", "i2v", "v2v", "flf2v", "api", "workflow", "template"]);
/** Weight formats: kept as a short tag so two builds of one model stay apart. */
const FORMAT = /^(int8|int4|fp8|fp16|bf16|nf4|gguf|q[2-8](_k(_[msl])?)?)$/i;
/** What a title says about the task, cut so only the model is left. */
const TASK_PHRASE = /\s+(text|image|picture|video|first and last frame|frames?)\s+to\s+(image|picture|video|3d)\b.*$/i;

/** The model in a title, with what the workflow does split off: "FLUX 3 Klein text to image" -> FLUX 3 Klein. */
export function splitModelTitle(title: string): {model?: string; rest: string} {
  const clean = title.split(" (")[0].split(" · ")[0].trim();
  const words = clean.split(/[\s_]+/).filter(Boolean);
  for (let n = words.length; n > 0; n--) {
    const hit = KNOWN.find((known) => known.key === key(words.slice(0, n).join("")));
    if (hit) return {model: hit.name, rest: words.slice(n).join(" ")};
  }
  return {rest: clean};
}

/** The short, normal name of the model a workflow runs on. */
export function modelName(title: string): string {
  const {model, rest} = splitModelTitle(title);
  const tags = rest.split(/[\s_]+/).filter((word) => FORMAT.test(word)).map((word) => word.toLowerCase());
  if (model) return [model, ...tags].join(" ");
  const clean = title.split(" (")[0].split(" · ")[0].trim();
  const id = /_/.test(clean) && !/\s/.test(clean);
  const words = id ? clean.split("_").filter((word) => !TASK_WORDS.has(word.toLowerCase())) : [clean.replace(TASK_PHRASE, "")];
  const name = words.join(" ").trim();
  return name ? (id ? name[0].toUpperCase() + name.slice(1) : name) : clean;
}

/* Task router: what a person wants to do, mapped to the packs that can do it, best first.
   A screen asks for a task and gets the first pack that is ready on this computer, with the
   reason in plain words. The order is the product decision (user, 2026-10-31): FLUX 3 Klein
   creates images, Fibo 2.0 edits them, MiniMax H3 makes video. Later entries are fallbacks for
   a computer that does not have the first one installed. */

export type TaskId =
  | "image.create" | "image.edit" | "image.combine" | "image.tryon" | "image.material" | "image.cutout" | "image.angles" | "image.views" | "image.relight" | "image.upscale" | "image.sheet"
  | "image.modify" | "image.detail-upscale"
  | "image.layers.objects" | "image.layers.edges" | "image.layers.fill" | "image.layers.plate" | "image.layers.draw"
  | "video.create" | "video.from-image" | "video.first-last" | "video.upscale"
  | "video.swap-person" | "video.swap-thing" | "video.previs"
  | "audio.clip-sfx";

export type Task = { label: string; candidates: readonly string[]; reason: string };

const FLUX_FIRST_EDITS = ["flux2-klein-edit", "fibo2-edit", "qwen-image-21-edit"] as const;
/** Shared by a task and the layer block that does the same job with the same models. */
const MODIFY_EDITS = ["minimax-h3-image-edit", "fibo2-edit", "qwen-image-21-edit"] as const;
const CUTOUT = ["bg-remove-birefnet"] as const;
/** MiniMax H3 Image with references: the one editor that takes eight pictures (Picture 1 + seven references, reference-ports.ts).
 *  Last in Edit, Combine and Try on, so it is offered without changing their tested defaults; with more than four pictures it is
 *  the only model that fits. */
const H3_EDIT = "minimax-h3-image-edit";

export const TASKS: Readonly<Record<TaskId, Task>> = {
  "image.create": { label: "Create image", candidates: ["fibo2-t2i", "ming-image-t2i", "flux2-klein-t2i", "qwen-image-21-t2i", "minimax-h3-image-t2i", "moss-image-t2i"], reason: "Fibo 2.0 creates an image in 4 steps and keeps Create and Modify on one local model; Ming-Image 0.2 Design is the choice for lettering, posters and layouts (A/B 2026-12-04: closer to the prompt, 5 s against 3 s warm); MOSS-Image last: the first-setup starter on 8-16 GB cards, used where nothing above is ready" },
  "image.edit": { label: "Edit image", candidates: ["fibo2-edit", "flux2-klein-edit", "qwen-image-21-edit", H3_EDIT], reason: "Fibo 2.0 Edit Turbo: most consistent image editor for materials, relighting and scene edits" },
  "image.combine": { label: "Combine pictures", candidates: [...FLUX_FIRST_EDITS, H3_EDIT], reason: "FLUX 3 Klein takes one picture's look onto another's subject (\"render @2 in the style of @1\"): Fibo 2.0 Edit kept the subject unchanged and its prompt helper sees only picture 1 (A/B 2026-12-07, car and lamp in a vacuum's style)" },
  "image.tryon": { label: "Try on", candidates: [...FLUX_FIRST_EDITS, H3_EDIT], reason: "FLUX 3 Klein keeps the person, pose and multi-panel framing intact while fitting garments" },
  "image.material": { label: "Material swatch", candidates: FLUX_FIRST_EDITS.slice(0, 2), reason: "FLUX 3 Klein edit turns a part of a picture into a flat, seamless swatch of its material (A/B 2026-12-01: Fibo keeps the object's seams and pockets)" },
  "image.cutout": { label: "Remove background", candidates: CUTOUT, reason: "BiRefNet cuts the subject out on this computer" },
  "image.angles": { label: "Camera angles", candidates: ["qwen-image-21-angles", "flux2-klein-angles"], reason: "Qwen Image 2.1 with the Multiple-Angles LoRA really moves the camera (front-left, back, side, high) in about 10 s a view; FLUX 3 Klein angles barely changed the view (A/B 2026-12-07)" },
  "image.views": { label: "New views", candidates: ["minimax-h3-image-edit", "fibo2-edit"], reason: "MiniMax H3 Image really turns the camera round a subject (front, side, back, back three-quarter) on a clean background at 4 MP in about 25 s a view; Fibo 2.0 Edit mirrored it and Qwen 2.1 angles bent it and greyed the background (A/B 2026-12-07)" },
  "image.relight": { label: "Relight", candidates: ["flux2-klein-relight"], reason: "FLUX 3 Klein relight" },
  "image.sheet": { label: "Character sheet", candidates: ["minimax-h3-image-edit"], reason: "MiniMax H3 Image draws the Film Studio sheet from a picture of any shape: always 16:9, 6 MP (cf-refgen characterSheet)" },
  "image.upscale": { label: "Upscale image", candidates: ["minimax-h3-refine-upscale", "z-image-2k-upscale", "upscale-image-esrgan"], reason: "MiniMax H3 Refine + ChromaLock: enlarges to 2K, 4K, 8, 12 or 20 MP while locking colours onto the picture" },
  "image.modify": { label: "Modify in FotoField", candidates: MODIFY_EDITS, reason: "FotoField's Edit model list, best first (user ranking 2026-11-15): MiniMax H3 Image, Fibo 2.0, Qwen Image 2.1; FLUX 3 Klein stays for creating, not edits. Kept apart from image.edit, whose Fibo-first order Canvas uses" },
  "image.detail-upscale": { label: "Detail upscale", candidates: ["fibo2-edit", "z-image-2k-upscale"], reason: "FotoField's detail upscale redraws the picture larger with Fibo 2.0 Edit; Z-Image 2K takes over where Fibo is not ready" },
  /* The layer split's building blocks (src/image/layer-blocks.ts,): every tool that finds, cuts, fills or
     redraws parts of a picture asks these, so one block can be swapped for a model under comparison. A block with no
     list here takes the packs whose manifest declares its function in `provides`. */
  "image.layers.objects": { label: "Find objects", candidates: [], reason: "Packs that provide segment: SAM 3 finds people, things and lettering by name, one mask per object" },
  "image.layers.edges": { label: "Soft object edges", candidates: CUTOUT, reason: "BiRefNet gives each object soft edges with loose hair, as in Remove background" },
  "image.layers.fill": { label: "Fill a hole", candidates: [], reason: "Packs that provide remove: LaMa fills a hole from its surroundings in about a second with no prompt; a narrow hole keeps its fill" },
  "image.layers.plate": { label: "Remove inside a mask", candidates: [], reason: "Packs that provide precision-edit: FLUX 3 Klein preserve edit removes inside a mask, aligned to the source" },
  "image.layers.draw": { label: "Redraw and complete", candidates: MODIFY_EDITS, reason: "Redraws the background behind larger holes and completes hidden parts of a layer; Modify's order until a block comparison picks a winner" },
  "video.create": { label: "Create video", candidates: ["pi-h3-t2v", "hyperflow-h3-flash-t2v"], reason: "pi-H3 creates video with sound from a description in four steps: about twice as fast as HyperFlow H3 Flash, closer to the prompt and with clearer sound (,)" },
  "video.from-image": { label: "Picture to video", candidates: ["pi-h3-i2v", "hyperflow-h3-flash-i2v"], reason: "pi-H3 animates a picture in four steps with clean sound and mouth movement, colour hold and an end picture, drawn as it was first set up (32B text model, about 1024x576): the user picked it over HyperFlow 2K on the same café picture, prompt and seed (2026-12-06,); HyperFlow H3 Flash takes over for reference pictures and Keep face" },
  "video.first-last": { label: "First and last frame", candidates: ["pi-h3-i2v", "hyperflow-h3-flash-flf2v"], reason: "pi-H3 takes the end picture natively (last_frame) and ends on it, drawn like Picture to video ( steps 4 and 6,); HyperFlow H3 Flash is the fallback" },
  "video.upscale": { label: "Upscale video", candidates: ["relayvsr-video-upscale", "seedvr2-video-upscale", "nvidia-vfx-upscale"], reason: "RelayVSR 2x (detail 0.3): calm 2K motion without AI shimmer, twice as fast at high resolution" },
  "video.swap-person": { label: "Replace character", candidates: ["openjutsu-h3-swap"], reason: "MiniMax H3 character swap" },
  "video.swap-thing": { label: "Swap a thing", candidates: ["h3-object-swap-hyperflow-area", "h3-object-swap-hyperflow"], reason: "HyperFlow H3 Flash swaps only the tracked area; the rest stays the source" },
  "video.previs": { label: "Grey-block to video", candidates: ["previs-to-video-hyperflow"], reason: "HyperFlow H3 Flash turns grey shapes into your character, vehicle and place" },
  "audio.clip-sfx": { label: "Clip sound effects", candidates: ["clip-sfx-hunyuan-foley"], reason: "HunyuanVideo-Foley (FP8) reads the clip's frames and generates 48 kHz synchronized sound effects locally." },
};

export type Routed<T> = { task: TaskId; pack: T; reason: string; fallback: boolean };

/** Can this pack take a request that carries these inputs (start/end picture, references)? It needs a port for each. */
export const takesInputs = (pack: { inputs?: readonly { id: string }[] }, needs: readonly string[]) =>
  needs.every(role => pack.inputs?.some(port => port.id === role) ?? false);

/** The first candidate of a task that `ready` contains and that takes `needs`, or undefined when none does here.
 *  The order is the task's, never an engine's name: a pack that cannot take the request's inputs is
 *  skipped by what it can do, so a plain start picture may go to pi-H3 while references stay on HyperFlow. */
export function routeTask<T extends { id: string; inputs?: readonly { id: string }[] }>(task: TaskId, ready: readonly T[], needs: readonly string[] = []): Routed<T> | undefined {
  const candidates = taskPacks(task, ready), trial = candidates[0] !== TASKS[task].candidates[0] ? candidates[0] : undefined;
  const reason = trial ? `Trial: ${trial} is tried first (CREATIVEFIELD_IMAGE_TRIAL)` : TASKS[task].reason;
  for (const [index, id] of candidates.entries()) {
    const pack = ready.find((m) => m.id === id);
    if (!pack || !takesInputs(pack, needs)) continue;
    if (index === 0) return { task, pack, reason, fallback: false };
    const first = ready.find((m) => m.id === candidates[0]);
    return { task, pack, reason: first ? `Fallback: ${candidates[0]} cannot take ${needs.join(", ")}` : `Fallback: ${candidates[0]} is not ready here`, fallback: true };
  }
  return undefined;
}

/** What a screen knows when it opens: the packs ready on this computer and the models a person picked (per task). */
export type ModelPrefs = { ready?: ReadonlySet<string>; choices?: Partial<Record<TaskId, string>> };

/** The model a screen opens with, the one rule for every tool that picks a default: the person's own pick while it is
 *  still offered, else the first ready pack in the task's order, else the first offered one (with its Install notice). */
export function defaultModel<T extends { id: string; inputs?: readonly { id: string }[] }>(task: TaskId, offered: readonly T[], { ready, choices }: ModelPrefs = {}): T | undefined {
  return offered.find(pack => pack.id === choices?.[task])
    ?? routeTask(task, offered.filter(pack => ready?.has(pack.id)))?.pack
    ?? routeTask(task, offered)?.pack;
}

/** What the trial switch reads from a pack: the server's mark and what the pack's own manifest says it does. */
export type TrialPack = { id: string; trial?: boolean; trialOrder?: number; tasks?: readonly string[]; role?: { task: string } };
/** Does this pack qualify for a task: it is already a candidate, its manifest role names the task, or its `tasks` list does. */
export const qualifiesFor = (pack: Omit<TrialPack, "trial">, task: TaskId): boolean =>
  TASKS[task].candidates.includes(pack.id) || pack.role?.task === task || !!pack.tasks?.includes(task);

/** Every pack a task may use, best first, so screens can keep the others out of their default picks. Given the packs a
 *  screen knows (`pool`), the one the server marks as the trial (CREATIVEFIELD_IMAGE_TRIAL, server/catalogue.ts) comes
 *  first in each task it qualifies for; without a trial pack the order is exactly the task's. */
export function taskPacks(task: TaskId, pool: readonly object[] = []): readonly string[] {
  // Image packs opt in through their role once. Every picker using this task
  // inherits the same list, retaining the established order and trial preference.
  const declared = task==="image.create"||task==="image.edit"||task==="image.modify"
    ? (pool as readonly {id?:string;role?:{tool:string;task:string}}[]).filter(p=>p.role?.tool==="create"&&p.role.task===(task==="image.modify"?"image.edit":task)).flatMap(p=>p.id?[p.id]:[])
    : [];
  const candidates = [...new Set([...TASKS[task].candidates,...declared])];
  // Keep the preferred workflow first even when a comparison pack sorts earlier in the catalogue.
  const trials = (pool as readonly Partial<TrialPack>[])
    .filter((pack): pack is TrialPack => pack?.trial === true && typeof pack.id === "string" && qualifiesFor(pack as TrialPack, task))
    .sort((a,b)=>(a.trialOrder??0)-(b.trialOrder??0));
  return [...new Set([...trials.map(pack=>pack.id),...candidates])];
}

const videoCreationTasks = ["video.create", "video.from-image", "video.first-last"] as const;
const legacyVideoCreation = new Set(["h3-t2v", "h3-i2v", "h3-flf2v", "minimax-h3-video"]);
const replacedVideoTools = new Set(["h3-effects", "h3-object-swap", "previs-to-video"]);

export const isSupersededLocalVideoWorkflow = (id: string) => legacyVideoCreation.has(id) || replacedVideoTools.has(id);

/** Named legacy workflows remain valid for saved shots and explicit recreation. */
export function isSelectedVideoCreate(id:string):boolean {
  return isFlashVideoCreate(id) || legacyVideoCreation.has(id);
}

/** Area-only swap is the default since LATER-2002 passed three runs; the full-frame pack stays as fallback. */
export const isObjectSwapWorkflow = (id: string) => id === "h3-object-swap" || taskPacks("video.swap-thing").includes(id);
export const FLASH_EFFECT_CLIPS_ID = "h3-effects-hyperflow";
export const isEffectClips = (id: string) => id === FLASH_EFFECT_CLIPS_ID || id === "h3-effects";
/** Keep the Flash experiment addressable for explicit runs and recreation. */
export const isOpenJutsuSingleSwap = (id: string) => id === "openjutsu-h3-swap-hyperflow" || taskPacks("video.swap-person").includes(id);

/** Qualified workflows for new Create Video and Storyboard setups: every candidate of a creation task, so a
 *  computer without the first one still gets the fallback, and a saved choice of the second stays valid. */
export const isFlashVideoCreate = (id: string) => videoCreationTasks.some(task => taskPacks(task).includes(id));

/** The picture-to-video hand-off: the task's first pack that takes a start picture, even in an offline draft. */
export function routeImageToVideo<T extends {id:string;inputs:readonly {id:string;type:string}[]}>(ready:readonly T[]):{pack:T;inputId:string}|undefined {
  const pack=routeTask('video.from-image',ready.filter(item=>item.inputs.some(port=>port.type==='image'&&port.id==='start_image')),['start_image'])?.pack;
  return pack?{pack,inputId:'start_image'}:undefined;
}

/** Preparing a draft does not require a running worker; prefer one when available. */
export function routeImageToVideoDraft<T extends {id:string;inputs:readonly {id:string;type:string}[]}>(ready:readonly T[],available:readonly T[]):{pack:T;inputId:string}|undefined {
  return routeImageToVideo(ready) ?? routeImageToVideo(available);
}

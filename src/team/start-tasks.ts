/* The start screen: everything ComfyField can do, as tasks in plain words, each linking straight to its screen.
   Only tasks this computer can run now appear (rule 26); the rest are left out, never hinted. Tasks are grouped by
   the app's four tools (DOC-2153): Create something new, Change what you have, Upscale it, or plan a film. */
export type StartTaskId =
  | "block" | "effect-clips" | "swap-person" | "copy-moves" | "new-look" | "swap-thing" | "sharpen" | "video" | "film" | "filmstudio"
  | "keyframes" | "picture" | "fix-picture" | "angles" | "character" | "ad"
  | "talk" | "model3d" | "library";
export type StartGroup = "Create" | "Change" | "Upscale" | "Film Studio";
/** What a task needs on this computer, matching the app's own readiness flags. */
export type StartNeed = "replace" | "motion" | "effects" | "restyle" | "film" | "block" | "h3effects" | "adimage" | "remiximage" | "edit" | "vfx" | "video" | "image" | "audio" | "always";
/** `workflow` names the one workflow the task opens in the composer; without it the href alone picks the default. */
export type StartTask = { /** One of a few promoted tiles: picture edge to edge, name in bold on it. */ promo?: boolean; /** A loop that plays on a promoted tile. */ video?: string; /** The product leads with this task: it comes first and wears the brand ring (FotoField and Film Studio, user 2026-11-30). */ featured?: boolean; /** A picture or loop from public/ that shows the result; the card shows the icon until there is one. */ thumb?: string; id: StartTaskId; group: StartGroup; label: string; text: string; href: string; needs: StartNeed; workflow?: string; /** Names of the models this tool can run with, as its model menu shows them. */ models?: string[] };

export const START_TASKS: StartTask[] = [
  { promo: true, video: "/examples/tiles/coast.mp4", id: "video", group: "Create", label: "Make a video", text: "From a photo or from a few words.", href: "#video/create", needs: "video", thumb: "/examples/tiles/coast.webp" },
  { video: "/examples/tiles/menu-picture.mp4", id: "picture", group: "Create", label: "Make a picture", text: "Describe it in words and get a picture.", href: "#image", needs: "image", thumb: "/examples/tiles/picture.webp" },
  { video: "/examples/tiles/effect-clips.mp4", id: "effect-clips", group: "Create", label: "Effect clips", text: "One photo, one effect: breathe fire, call a storm, let flowers bloom.", href: "#video/effects", needs: "h3effects" },
  { video: "/examples/tiles/ad.mp4", id: "ad", group: "Create", label: "Ad Studio", text: "Create a product shot and turn it into a video.", href: "#marketing", needs: "adimage" },
  { video: "/examples/tiles/talk.mp4", id: "talk", group: "Create", label: "Make it talk", text: "Type the words, get a voice.", href: "#audio", needs: "audio" },
  { video: "/examples/nav/model3d.mp4", id: "model3d", group: "Create", label: "3D models", text: "Preview a model you have or browse 3D templates.", href: "#3d", needs: "always" },
  { video: "/examples/tiles/menu-character.mp4", id: "character", group: "Create", label: "My characters", text: "Save a person once, then use them to replace a face, make a picture or fill a shot.", href: "#characters", needs: "always" },
  { promo: true, video: "/examples/welcome-fotofield.mp4", id: "fix-picture", group: "Change", label: "FotoField", text: "Our free, open-source photo editor: layers, masks and AI edits.", href: "#imageedit/layers", needs: "always", thumb: "/examples/fotofield.webp", featured: true },
  { video: "/examples/tiles/swap-person.mp4", id: "swap-person", group: "Change", label: "Replace character", text: "Put a face from a photo onto someone in a video.", href: "#video/transform/person", needs: "replace" },
  { video: "/examples/features/swap-thing.mp4", id: "swap-thing", group: "Change", label: "Swap a thing", text: "Mark something in the clip and turn it into something else.", href: "#video/transform/swap", needs: "edit", thumb: "/examples/tiles/swap-thing.webp" },
  { video: "/examples/features/new-look.mp4", id: "new-look", group: "Change", label: "New look", text: "Same video as a cartoon, a painting or at night.", href: "#video/transform/restyle", needs: "restyle", thumb: "/examples/tiles/new-look.webp" },
  { video: "/examples/features/copy-moves.mp4", id: "copy-moves", group: "Change", label: "Copy moves", text: "Make your character dance or move like someone in a video.", href: "#motion", needs: "motion" },
  { video: "/examples/tiles/menu-angles.mp4", id: "angles", group: "Change", label: "Turn it around", text: "Turn an object in a photo around.", href: "#image/qwen-image-21-angles", needs: "image", thumb: "/examples/tiles/angles.webp" },
  { video: "/examples/tiles/menu-upscale.mp4", id: "sharpen", group: "Upscale", label: "Upscale", text: "Make a clip sharper, bigger or smoother.", href: "#video/enhance", needs: "vfx" },
  { promo: true, featured: true, video: "/examples/tiles/filmstudio.mp4", id: "filmstudio", group: "Film Studio", label: "Film Studio", text: "Our film editor: write the shots, make them on your own GPU, cut them with effects and export the film.", href: "#block/film", needs: "always" },
  { video: "/examples/tiles/film.mp4", id: "film", group: "Film Studio", label: "Short film", text: "Write the shots, make each one, get one video.", href: "#video/storyboard", needs: "film", thumb: "/examples/tiles/film.webp" },
  { video: "/examples/tiles/keyframes.mp4", id: "keyframes", group: "Film Studio", label: "Keyframes", text: "Set the key pictures of a shot, then animate between them.", href: "#video/keyframes", needs: "film" },
  { video: "/examples/tiles/block.mp4", id: "block", group: "Film Studio", label: "Block a shot", text: "Draw a grey layout with a camera move, then make it a shot.", href: "#block", needs: "block" },
];

export const START_GROUPS: StartGroup[] = ["Create", "Change", "Upscale", "Film Studio"];

/** Tasks this computer can run now, in screen order. A task that is not set up here is left out. */
export function startTasks(ready: Partial<Record<StartNeed, boolean>>): StartTask[] {
  return START_TASKS.filter((task) => task.needs === "always" || !!ready[task.needs]);
}

/** The tasks whose name or line contains what was typed, then those that run a model of that name; an empty search keeps them all. */
export function matchTasks<T extends { label: string; text: string; models?: string[] }>(tasks: T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return tasks;
  const has = (text: string) => text.toLowerCase().includes(needle);
  const named = tasks.filter((task) => has(`${task.label} ${task.text}`));
  return [...named, ...tasks.filter((task) => !named.includes(task) && task.models?.some(has))];
}

/** "#video/transform/swap" opens the Change page with that card chosen. */
export function changeChoiceFromHash(hash: string): "motion" | "swap" | "restyle" | "person" | "upscale" | "cutout" | "reframe" | undefined {
  const choice = hash.replace(/^#/, "").split("/")[2];
  return choice === "motion" || choice === "swap" || choice === "restyle" || choice === "person" || choice === "upscale" || choice === "cutout" || choice === "reframe" ? choice : undefined;
}

/** The featured tools (FotoField, Film Studio) lead the grid, the rest keep their order. */
export function leadFeatured<T extends { featured?: boolean }>(tasks: T[]): T[] {
  return [...tasks.filter((task) => task.featured), ...tasks.filter((task) => !task.featured)];
}

import {changeChoiceFromHash} from "./start-tasks";

/* What the hash asks for, and what to say when that screen cannot open yet.
   One place decides this (rule 26): a screen that is not ready, or a hash that names no
   screen, says in plain words what is missing and offers the one action that works now.
   It never quietly shows the Library instead. */

export type RouteNext = { label: string; href: string };

export type RouteState =
  /** A screen of its own handles this route. */
  | { kind: "screen" }
  /** The team server has not said what this computer can run yet. */
  | { kind: "checking" }
  /** This route cannot open: say why, and offer one working next action. */
  | { kind: "missing"; title: string; text: string; next?: RouteNext };

export type RouteInput = {
  /** First part of the hash, e.g. "video". */
  section: string;
  hash?: string;
  workflowIds?: string[];
  /** Video mode from the hash, e.g. "trim" for `#video/trim`. */
  mode?: string;
  /** This person may make things in this workspace. */
  canCreate: boolean;
  /** The workflow list has arrived, so readiness is known. */
  catalogueKnown: boolean;
  /** A video or motion workflow exists for this computer. Whether it can run right now is the
      screen's own problem to show, so a stopped ComfyUI never hides the screen. */
  video: boolean;
  effects?: boolean;
  motion: boolean;
  image: boolean;
  /** Audio requirements are known (the server answered). */
  audioKnown: boolean;
  audio: boolean;
  /** Supplied by the Trim route after checking the video tools. */
  trimKnown?: boolean;
  trim?: boolean;
};

/** Every hash this app opens a screen for. Anything else is a stale or mistyped link. */
export const ROUTES = ["make", "chat", "projects", "video", "motion", "image", "imageedit", "characters", "influencer", "marketing", "remix", "audio", "3d", "nodes", "catalogue", "library", "openjutsu", "workflow", "block"];

/** The landing page lives at #home and its sections at #home/<id>. */
export const LANDING_HASH = "#home";
const LANDING_KEY = "creativefield.landing.v1";

/** A browser that has never seen the landing page; it opens there once, without a hash. */
export function firstVisit(): boolean {
  try { return !localStorage.getItem(LANDING_KEY); } catch { return false; }
}
export function markLandingSeen() {
  try { localStorage.setItem(LANDING_KEY, "seen"); } catch { /* storage may be unavailable */ }
}

/** The design system, node prototype and landing page are separate entry views. A first visit without a hash lands on the landing page. */
export function rootViewFromHash(hash: string, first = false): "app" | "showcase" | "node-design" | "home" {
  if (hash === LANDING_HASH || hash.startsWith(`${LANDING_HASH}/`) || (first && (hash === "" || hash === "#"))) return "home";
  return hash==="#ds"?"showcase":hash==="#nodedesign"?"node-design":"app";
}

/** Keep old Models bookmarks useful when the catalogue moved. */
export function sectionFromHash(hash: string): string {
  const section=(hash.replace(/^#/,"")||"make").split("/")[0];
  return section==="models"?"catalogue":section;
}

const MODELS: RouteNext = { label: "Open Models", href: "#catalogue" };
const CHECKING: RouteState = { kind: "checking" };
const READ_ONLY: RouteState = { kind: "missing", title: "You cannot make this here yet", text: "Ask a workspace admin to let you make things." };
const unknown = (): RouteState => ({ kind: "missing", title: "This page does not exist", text: "The link may be old or misspelled. All tools shows what this computer can do.", next: { label: "All tools", href: "#make" } });
const notReady = (title: string, text: string): RouteState => ({ kind: "missing", title, text, next: MODELS });

/** The screen a hash opens, or the reason it cannot open yet. */
export function routeState(input: RouteInput): RouteState {
  const { section, mode = "create" } = input;
  if (!ROUTES.includes(section)) return unknown();
  const parts=input.hash?.replace(/^#/,"").split("/")??[];
  if(section==="workflow"||(section==="video"&&parts[1]&&!['create','storyboard','keyframes','transform','trim','replace','edit','effects','enhance'].includes(parts[1]))){
    if(!input.catalogueKnown)return CHECKING;
    if(!parts[1]||!input.workflowIds?.includes(parts[1]))return unknown();
  }
  if(section==="video"&&parts[1]==="transform"&&parts[2]&&parts[2]!=="edit"&&!changeChoiceFromHash(input.hash??""))return unknown();
  if(section==="image"&&parts[1]&&input.catalogueKnown&&!input.workflowIds?.includes(parts[1]))return unknown();
  if(section==="3d"&&parts[1]==="image"&&parts[2]&&parts[2]!=="auto"&&input.catalogueKnown&&!input.workflowIds?.includes(parts[2]))return unknown();
  switch (section) {
    case "remix":
      if (!input.catalogueKnown) return CHECKING;
      return input.image ? {kind:"screen"} : notReady("Remix Studio is not ready here", "Fibo or Qwen image edit is needed to create variations.");
    case "marketing":
      if (!input.catalogueKnown) return CHECKING;
      return input.image ? {kind:"screen"} : notReady("Ad Studio is not ready here", "An image editing workflow is needed for product images.");
    case "audio":
      if (!input.audioKnown) return CHECKING;
      if (!input.canCreate) return READ_ONLY;
      return input.audio ? { kind: "screen" } : notReady("Audio is not ready here", "This computer cannot make audio yet. Models shows what is ready.");
    case "video":
      if (mode === "effects" && input.effects === false) {
        if (!input.catalogueKnown) return CHECKING;
        return input.canCreate ? notReady("Effects is not ready here", "Set up HyperFlow H3 Flash for Effects in Models.") : READ_ONLY;
      }
      if (mode === "trim") {
        if (!input.trimKnown) return CHECKING;
        if (!input.canCreate) return READ_ONLY;
        return input.trim ? { kind: "screen" } : notReady("Trimming is not ready here", "This computer cannot cut or extend a clip yet. Models shows what is ready.");
      }
      // Change, Storyboard, Edit and Effects mount their own screen once the list is known.
      if (mode !== "create") return input.catalogueKnown ? { kind: "screen" } : CHECKING;
      if (!input.catalogueKnown) return CHECKING;
      return input.video ? { kind: "screen" } : notReady("Video is not ready here", "This computer cannot make video yet. Models shows what is ready.");
    case "motion":
      if (!input.catalogueKnown) return CHECKING;
      return input.motion ? { kind: "screen" } : notReady("Motion is not ready here", "This computer cannot copy motion yet. Models shows what is ready.");
    case "image":
      if (!input.catalogueKnown) return CHECKING;
      return input.image ? { kind: "screen" } : notReady("Pictures are not ready here", "This computer cannot make pictures yet. Models shows what is ready.");
    default:
      return { kind: "screen" };
  }
}

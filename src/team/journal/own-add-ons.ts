import {JOURNAL_MEDIA,type JournalPost} from "./types";

const m = (file: string) => `${JOURNAL_MEDIA}/own-add-ons/${file}`;

/* How CreativeField's own ComfyUI add-ons reach the engine by themselves (, rule 6 of the architecture
   skill). Every fact here was checked in a real install into an empty folder on 10 December 2026. */
export const OWN_ADD_ONS: JournalPost = {
  slug: "own-add-ons",
  kind: "Release notes",
  date: "11 December 2026",
  title: "Our own add-ons now set themselves up",
  lead: "Quick select, Remove, the detail pass and four more parts of CreativeField run inside the picture and video engine. Until now someone had to copy them there by hand. Now they travel inside the app and put themselves in place on a fresh install, after every update, and on a ComfyUI you already had.",
  thumb: m("thumb.svg"),
  blocks: [
    {kind: "facts", items: [
      {value: "7", label: "add-ons of our own, placed without a single copy by hand"},
      {value: "3 min", label: "fresh engine install on our test computer, add-ons included"},
      {value: "81 MB", label: "part finder files, downloaded and checked with the rest"},
      {value: "0", label: "steps for you"},
    ]},

    {kind: "text", text: "Some of what CreativeField does happens inside the engine that draws your pictures and clips: the part finder behind quick select, the Remove step that makes clean plates for layers, the detail pass that redraws faces and lettering, and a few helpers for video. Those pieces are ours. They used to live on our own computers only, copied there by hand, so a new installation simply did not have them."},

    {kind: "figure", wide: true, src: m("flow.svg"), alt: "Three moments (a fresh install, every app start, Install on your own ComfyUI) lead into one step that copies, stamps and swaps the add-ons; the engine then holds all seven and the part finder files", caption: "Three moments, one way in: the app copies its own add-ons into the engine, marks each with a fingerprint, and swaps the old copy out in one move."},

    {kind: "heading", text: "When it happens"},
    {kind: "steps", items: [
      {title: "A fresh install", text: "When CreativeField sets up its engine, all seven add-ons go in with it, along with what they need. The engine is only switched on after it has started once with every one of them loaded."},
      {title: "Every app start", text: "An update can bring newer versions. At start the app compares each add-on's fingerprint and replaces only the ones that changed. The engine picks them up the next time it starts."},
      {title: "On a ComfyUI you already had", text: "If a tool needs one of our add-ons and your ComfyUI does not have it, Install puts it there, together with any files it needs, and restarts ComfyUI once."},
    ]},

    {kind: "heading", text: "Careful with what is yours"},
    {kind: "list", items: [
      "A copy you made yourself is left exactly as it is. Only Install replaces it, and only when you ask.",
      "The old copy is moved aside before the new one goes in. A swap that stops half way never leaves two versions for the engine to load.",
      "The part finder's model files come from their publisher and are checked against their fingerprint before they are used.",
    ]},

    {kind: "heading", text: "Why it matters"},
    {kind: "text", text: "Quick select, the material drop on the canvas and splitting a picture into layers all start from the part finder. On a new computer they now work from the first day, on the same fast version we use ourselves, without a word about folders."},

    {kind: "heading", text: "How we decide from now on"},
    {kind: "text", text: "Every new feature that needs something inside the engine is now checked against one question first: is it built in, is it a reviewed add-on by someone else, is it an add-on of ours, or does it belong in the app instead? Whatever the answer, it installs by itself. An automatic check stops any change that would ask a person to copy something by hand."},

    {kind: "links", items: [
      {label: "Try quick select on the Canvas", href: "#canvas"},
    ]},
  ],
};

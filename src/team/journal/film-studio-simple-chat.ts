import {JOURNAL_MEDIA,type JournalPost} from "./types";

const m = (file: string) => `${JOURNAL_MEDIA}/film-studio-simple-chat/${file}`;

/* Release notes for 0.4.7: what the Film Studio timeline and the Simple chat can do now. Screens and the 9:16 clip are
   from the running studio; the clip is a real export of a portrait cut, three of our own shots. */
export const FILM_STUDIO_SIMPLE_CHAT: JournalPost = {
  slug: "film-studio-simple-chat",
  kind: "Release notes",
  date: "30 November 2026",
  title: "The Film Studio edits like an editor now, and the studio fits in one chat",
  lead: "Two bigger pieces landed in 0.4.7. The Film Studio timeline grew into a real editor: a second picture track, effects, nests, and a frame per clip that also cuts the film in 9:16 or 1:1. And Simple mode puts the same studio behind one chat, with projects as folders on the left.",
  thumb: m("thumb.webp"),
  blocks: [
    {kind: "figure", wide: true, src: m("film-studio.webp"), alt: "The Film Studio with a 265-clip film on the timeline: picture tracks V1 and V2, a VFX row and five sound rows", caption: "The Film Studio with the Maya and Kip heist: 265 clips, V1 and V2, a VFX row, music and sound effects on their own rows."},
    {kind: "facts", items: [
      {value: "V1 + V2", label: "two picture tracks and a VFX row"},
      {value: "9:16 · 1:1", label: "cuts from the same edit"},
      {value: "Ctrl+G", label: "groups and nests"},
      {value: "1 GPU", label: "local, no credits"},
    ]},

    {kind: "heading", text: "The timeline"},
    {kind: "list", items: [
      "Select several clips, move them together, overwrite or ripple, close all gaps with G, cut at the playhead with C.",
      "A dragged clip pushes the others aside where a blue line shows. A + on the cut between two clips puts a new shot in between, and sounds, VFX and Picture 2 move along with the picture.",
      "Lock Picture or Sound by clicking the track name; an eye per picture line hides it.",
      "Groups (Ctrl+G) and nests that read as one clip, with their own tab and an Unnest button.",
      "Copy a clip in one project and paste it into another, where the pointer is. Point at a picture box and press Ctrl+V to paste a picture into it.",
      "In and Out on the ruler set the export range.",
    ]},

    {kind: "heading", text: "Effects and a second picture"},
    {kind: "text", text: "Picture 2 (V2) sits over the main track. Ready-made VFX with sliders go on the VFX row, drawn over Picture 2, with a full-size preview: social transitions on cuts, grain in mono or colour, and a cut transition dropped on a VFX clip becomes its look. The Effects panel folds into groups and has its own search."},

    {kind: "heading", text: "A frame per clip, and portrait and square cuts"},
    {kind: "figures", items: [
      {src: m("portrait.webp"), video: m("portrait.mp4"), film: true, alt: "A 9:16 export: a rider in the desert, an astronaut at a window, a young man writing by candlelight", caption: "A real 9:16 export of a 16:9 edit, 8.6 seconds with sound."},
      {src: m("frame.webp"), alt: "The writer's 16:9 shot, darkened outside a bright 9:16 window to the right of centre", caption: "The writer's shot as rendered, 16:9. The blue window is his portrait frame, moved to the right; the other two shots use the centre."},
    ]},
    {kind: "text", text: "Every placed clip can show another part of its picture: a zoom up to 400 % and a position you drag in the viewer. The viewer and the export crop the same way, before the output size, so nothing is scaled twice. A chip on the viewer switches the cut to 9:16 or 1:1, and each shape keeps its own frame per clip. Framing the portrait cut leaves the landscape one exactly as it was, and Export has a Shape menu for 1080 × 1920 or 1080 × 1080."},

    {kind: "heading", text: "Calmer panels"},
    {kind: "text", text: "Clips, References and Effects are rounded boxes that move between the left and the right, dock between the right panel's sections and fold by name. Descriptions sit behind a small i, sliders are thinner, the render controls share the play row, and the full view of a picture crops it, edits it from words or draws it anew."},

    {kind: "heading", text: "Simple mode: the studio in one chat"},
    {kind: "figure", wide: true, src: m("simple-chat.webp"), alt: "Simple mode: projects and chats on the left, two lighthouse keeper pictures as turns, an input with a model menu at the bottom", caption: "Simple mode. Projects are folders, chats sit inside them, and every turn is a run with its pictures and tools."},
    {kind: "text", text: "Simple mode is a view, not a second product. A chat is a thin record over runs: you write what you want, the request goes through the same pipeline as the Studio, and the reply is the run's own result tile, which also lands in the Library. Local Qwen reads the request first and picks the function, a model menu shows the ready models that can take it, and a follow-up like \"replace the sky\" edits the newest picture. Under each picture sit the full view's quick tools: Quick crop, Annotate, Modify with AI, Animate. The switch between Studio and Simple is in the account menu."},

    {kind: "status",
      works: [
        "Pictures and video in one chat, on the same run targets as the Studio.",
        "Portrait and square exports from a 16:9 edit, a frame per clip and per shape.",
        "Effects, nests, groups and a second picture track in the Film Studio.",
      ],
      open: [
        "The portrait frame is set by hand; following the subject on its own is next.",
        "In Simple mode, tools other than pictures and video still open in the Studio.",
      ]},
    {kind: "links", items: [
      {label: "Making a film in the Film Studio", href: "#home/journal/film-studio"},
      {label: "The Effects panel", href: "#home/journal/film-studio-effects"},
      {label: "Open the Film Studio", href: "#video/storyboard"},
      {label: "Open Simple mode", href: "#chat"},
    ]},
  ],
};

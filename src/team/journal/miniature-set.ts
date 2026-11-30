import {JOURNAL_MEDIA,type JournalPost} from "./types";

const m = (file: string) => `${JOURNAL_MEDIA}/miniature-set/${file}`;

/* The prompt as it went into MiniMax H3 Image, read back from the still's own metadata. */
const STILL_PROMPT = `FILM STILL: a leaked behind-the-scenes phone photo from a big-budget disaster film shoot.
FRAME: vertical, handheld at chest height, slightly tilted, shot from behind two crew members. A huge, intricate miniature coastal city sits on a wooden platform on a dark soundstage: tiny skyscrapers, streets with toy-sized cars, a harbour. A wall of real water is bursting through the miniature harbour and flooding the streets, spray frozen mid-air. Around the set stand a full-size film crew for scale: a camera operator on a dolly with a big cinema camera, a grip holding a flag, and in the foreground a woman with long blonde hair in a yellow and black bomber jacket, watching the flood on a monitor in her hands.
LIGHT: hard tungsten set lights from above, cool blue fill bouncing off the water, practical work lights, deep dark stage behind.
MOMENT: the exact second the water hits the first buildings; everyone is still, watching.
LOOK: real photograph, phone camera, slight motion blur on the spray, natural skin, true scale contrast between the giant crew and the tiny city, no text, no logos.`;

export const MINIATURE_SET: JournalPost = {
  slug: "miniature-film-set",
  kind: "Case study",
  date: "30 November 2026",
  title: "A leaked miniature film set, made locally",
  lead: "You have probably seen these: a phone shot from a film set where a giant crew stands around a tiny city and real water floods it. They are usually made with cloud presets. We are rebuilding short formats like this one as local pipelines, and this is the first.",
  thumb: m("thumb.webp"),
  blocks: [
    {kind: "figures", items: [
      {src: m("short.webp"), video: m("short.mp4"), film: true, alt: "The miniature film set short, with sound", caption: "The short, 4.25 seconds with sound: half a second of the payoff, then the clip from the start."},
      {src: m("still.webp"), alt: "A crew around a miniature city on a soundstage, water pouring over its edge, a woman in a yellow and black jacket filming on her phone", caption: "The start still: MiniMax H3 Image, 8 megapixels, 9:16, seed 7."},
    ]},
    {kind: "facts", items: [
      {value: "42 s", label: "the start still"},
      {value: "110 s", label: "the draft"},
      {value: "160 s", label: "the final"},
      {value: "1 GPU", label: "local, no credits"},
    ]},
    {kind: "text", text: "Nothing here is filmed. The crew, the tiny skyscrapers and the water all come from one written shot and one picture, rendered on one graphics card at home. The point of the exercise is not the clip itself but the pipeline: a format that people usually buy as a preset, rebuilt from parts the studio already has, so it can be run again with a different city, a different flood or a different crew."},

    {kind: "heading", text: "How it was made"},
    {kind: "steps", items: [
      {title: "A start still", text: "MiniMax H3 Image, text to picture, at 8 megapixels in 9:16. The prompt follows the shot sheet every keyframe in the studio uses: frame, light, moment, look. It took 42 seconds."},
      {title: "A 9:16 project", text: "A Film Studio project set to 9:16, with one 4-second clip that starts from the still."},
      {title: "A standard draft", text: "The draft shows the motion: a steady handheld creep towards the set. It took 110 seconds."},
      {title: "A final that keeps the draft", text: "Render final builds on the approved draft instead of starting over, so the crew and the set stay as they were. 160 seconds, 1088 × 1920, with sound."},
      {title: "The short", text: "Half a second of the payoff goes first, then the clip plays from the start. That is the whole edit."},
    ]},
    {kind: "quote", label: "The start still's prompt", text: STILL_PROMPT},

    {kind: "heading", text: "What it does not do yet"},
    {kind: "text", text: "The prompt asks for water bursting through the harbour and flooding the streets. In the picture and the clip it pours over the edge of the set into a pool instead, and the tiny streets stay dry. The scale reads, the crew holds still and nobody doubles, but the flood itself is the next thing to get right."},
    {kind: "text", text: "Two more formats are coming the same way: a transition that moves through a window into the next scene, and one character shown in four different looks."},
    {kind: "links", items: [
      {label: "Making a film in the Film Studio", href: "#home/journal/film-studio"},
      {label: "Open the Film Studio", href: "#video/storyboard"},
    ]},
  ],
};

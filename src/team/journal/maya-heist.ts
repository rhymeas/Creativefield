import {JOURNAL_MEDIA,type JournalPost} from "./types";

const m = (file: string) => `${JOURNAL_MEDIA}/maya-heist/${file}`;

export const MAYA_HEIST: JournalPost = {
  slug: "maya-heist",
  kind: "Work in progress",
  state: "Work in progress",
  date: "30 November 2026",
  title: "Maya and Kip: a heist, cut by cut",
  lead: "Our longest film so far, and not finished. A young builder, the tiny robot she made, two thieves in a black SUV and a submarine at the end of a pier. Here is where it stands, what works and what is still open.",
  thumb: m("pier.webp"),
  blocks: [
    {kind: "figure", wide: true, src: m("cut-v12.webp"), video: m("cut-v12.mp4"), film: true, alt: "Maya and Kip, the current cut with sound", caption: "Cut 12, 2 minutes 26 seconds, 65 shots, as it stood on 29 November. Rough in places; that is the point of this post."},
    {kind: "text", text: "Maya builds things. Kip is the golf-ball-sized robot she built, and he floats. On a golden evening in Miami Beach two men in a black SUV net Kip from her terrace and race for a submarine waiting at a pier. Maya and Theo follow in his convertible. At its heart it is a small story: a builder and her robot lose each other and win each other back, because he fights from inside the net and she has built something stronger."},

    {kind: "heading", text: "How we are working on it"},
    {kind: "text", text: "Each cut gets watched scene by scene, and the notes come back in plain words: \"he gets out while the car is still rolling\", \"the gull is about 80 % too large\", \"the pier looks different in every shot\". Each note is mapped to the shots it touches. The fixes happen in a copy of the Film Studio project, so the last good cut always stays playable. The first round of notes had 15 items and the fourth had 23. Most were about story flow, not about how a single frame looks."},
    {kind: "text", text: "The storytelling method checks the structure. A question ledger tracks what the audience wants to know and where the film answers it: whose robot is this, what do the men want, will she get him back. Cut lengths come from the method's hold times and sit on the song's beat, at 111.66 beats per minute. The music ends on an echo instead of a hard stop."},
    {kind: "figures", wide: true, items: [
      {src: m("gull.webp"), alt: "A gull on a glass railing, Kip floating behind the window", caption: "The opening: the gull lands, Kip watches from inside."},
      {src: m("loft.webp"), alt: "Maya on the terrace with a drink, Kip beside her", caption: "Morning at the villa."},
      {src: m("pedal.webp"), alt: "A foot floors the pedal of the SUV", caption: "The boss floors it onto the pier."},
    ]},
    {kind: "figures", wide: true, items: [
      {src: m("pier.webp"), alt: "Maya on the pier, the SUV ahead, a submarine surfacing", caption: "The pier, with the submarine surfacing."},
      {src: m("throw.webp"), alt: "Maya throws a water bubble holding the SUV", caption: "The throw. It has to read as really powerful; it is getting there."},
    ]},

    {kind: "status",
      works: [
        "The story order reads: the thieves look first and arrive after, and the chase runs one way.",
        "The gull is small now and glides in before it lands.",
        "Every cut is on the beat, and the music ends on an echo.",
        "All video renders locally: drafts in the Film Studio, then finals from the drafts.",
        "Start pictures are redone on MiniMax H3 Image after an earlier model doubled people and turned cars round.",
      ],
      open: [
        "The pier still changes between shots, and so does the submarine's distance.",
        "Kip stretching the net from inside failed twice and is left out for now.",
        "In the magnet shot Maya stands too far from the car.",
        "The escape shot's pier differs from the rest.",
        "The sound has not been listened through on this cut.",
        "Some long shots are still drafts, too long for a final on one card.",
      ]},

    {kind: "heading", text: "What the film has already changed in the studio"},
    {kind: "list", items: [
      "A final too long for the graphics card is now refused when you plan it, with the longest length that fits. Before, it crashed the worker.",
      "Sounds can fade out on an echo.",
      "Acceptance checks five frames per shot, including the last, after a clip that looked fine until its final second.",
      "Hold times come from the storytelling method, not from how long the model's clip happens to be.",
    ]},
    {kind: "text", text: "Next is the next round of notes, then one pass that makes the pier the same pier from the first shot to the last. We will post the cut again when it holds together."},
    {kind: "links", items: [{label: "How The Last Crossing was made", href: "#home/journal/the-last-crossing"}]},
  ],
};

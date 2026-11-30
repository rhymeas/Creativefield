import {JOURNAL_MEDIA,type JournalPost} from "./types";

const m = (file: string) => `${JOURNAL_MEDIA}/the-last-crossing/${file}`;

const SH066 = `On @Car deck a grey wave floods knee-deep past the rusted bollard as @Jonas's hands throw a full turn of the heavy slack lashing chain around the bollard and haul it tight, his yellow sleeves streaming, the water dragging at his legs; he holds on.
Medium close-up, 35mm low beside the rusted bollard, the bollard, the chain and his hands filling the frame, his knees and the flooding water around them, handheld, spray hitting the lens.`;

export const THE_LAST_CROSSING: JournalPost = {
  slug: "the-last-crossing",
  kind: "Case study",
  date: "29 November 2026",
  title: "The Last Crossing: a storm film made in the Film Studio",
  lead: "Forty-nine seconds on a Norwegian car ferry in a gale, nineteen shots on one graphics card. How the story was checked, how the world held together from shot to shot, and why the final now looks like the draft you approved.",
  thumb: m("film.webp"),
  blocks: [
    {kind: "figure", wide: true, src: m("film.webp"), video: m("film.mp4"), film: true, alt: "The Last Crossing, the finished film with sound", caption: "The Last Crossing, version 12, with sound. Rendered locally on an RTX 4090; graded, grained and mixed in the Film Studio."},
    {kind: "facts", items: [
      {value: "19", label: "shots"},
      {value: "49 s", label: "of film"},
      {value: "4242", label: "one seed for every shot"},
      {value: "1920 × 1080", label: "graded and grained"},
      {value: "−14 LUFS", label: "storm, effects and score"},
    ]},
    {kind: "text", text: "The last ferry of the night crosses a fjord in a gale. A wave tears one of the two lashing chains off the bow ramp. Jonas, the deckhand, ties the other one round a bollard on the flooded deck while Ingrid, the captain, has to choose between the rocks ahead and the boy below. Nobody speaks. Every turn of the story has to be seen."},

    {kind: "heading", text: "A page of script, then a story check"},
    {kind: "text", text: "The film started as one page of script. Each action line became one or two shots: what happens, in the present tense, with the light it happens in."},
    {kind: "text", text: "The first cut looked good and did not hold together. We rebuilt it with the storytelling method the Film Studio follows now. Every step a first-time viewer needs is on screen. Each weak moment gets three possible causes, and one is drawn with the film's seed. An independent reviewer checks the plan before anything renders, and the real frames after."},
    {kind: "list", items: [
      "A chain snapped and later held, with nothing on screen in between. Now one of two chains bursts and Jonas ties the other.",
      "Jonas jumped from the rail to the bow with no shot that moved him. Now he hauls himself back along the chain he tied.",
      "The payoff came before its cause. Now it is the pull, his look up to the wheelhouse, and her nod.",
    ]},

    {kind: "heading", text: "Six pictures hold the world together"},
    {kind: "text", text: "Everything the video model needed to keep the scene together fits on six pictures. Each person gets one sheet: a three-quarter headshot, a full body and a back view, on grey paper in flat light, so the scene can light them."},
    {kind: "figures", wide: true, items: [
      {src: m("ingrid.webp"), alt: "Character sheet of Ingrid, the captain, in three views", caption: "Ingrid, the captain"},
      {src: m("jonas.webp"), alt: "Character sheet of Jonas, the deckhand, in three views", caption: "Jonas, the deckhand"},
      {src: m("ferry.webp"), alt: "The ferry in three views on calm water", caption: "The ferry"},
    ]},
    {kind: "text", text: "The ferry got a sheet of its own after it turned out to be a different ship in every wide shot. Each place is an empty plate photographed from where the camera stands, with one named lamp over the spot where the action happens. One lesson from the plates: never name what will be added later. A plate that asked for \"room for a ship\" drew a ship."},
    {kind: "figures", wide: true, items: [
      {src: m("wheelhouse.webp"), alt: "The empty wheelhouse under a chart lamp", caption: "Wheelhouse"},
      {src: m("car-deck.webp"), alt: "The empty car deck with lashing chains and a sodium lamp", caption: "Car deck"},
      {src: m("fjord.webp"), alt: "The empty fjord in a storm, a small village at the far shore", caption: "Fjord"},
    ]},

    {kind: "heading", text: "Storyboard first, then two lines per shot"},
    {kind: "figure", src: m("storyboard.webp"), alt: "Four rough marker sketches of storyboard panels", caption: "Rough sketches, one per shot, drawn before anything renders. They are cheap, and they show a broken story early."},
    {kind: "text", text: "Every shot is two lines: what happens, then the camera. A name with an @ points at its reference, and a shot names only the people and places it shows. Face close-ups take the person's sheet only, not the location plate."},
    {kind: "quote", label: "The prompt of the shot where he ties the chain", text: SH066},

    {kind: "heading", text: "Drafts good enough to decide on"},
    {kind: "text", text: "Every shot renders first as a Standard draft on the film's one seed: drawn at about 1024 pixels, enlarged in latent space and redrawn at 1472 × 832. Faces, eyes and the lettering on a jacket hold at that size, so you judge the shot, not a sketch. The reviewer looks at five frames of each draft, including the last one."},
    {kind: "text", text: "That last frame matters. The drafts showed a reflection painted as a tiny figure on Ingrid's forehead, a second ferry appearing in the harbour, and Jonas letting go of the chain at the very end of a clip. Each of those shots was rewritten and rendered again before any final."},
    {kind: "figures", wide: true, items: [
      {src: m("sh032.webp"), video: m("sh032.mp4"), caption: "The ramp breaks loose"},
      {src: m("sh066.webp"), video: m("sh066.mp4"), caption: "He ties the chain round the bollard"},
      {src: m("sh080.webp"), video: m("sh080.mp4"), caption: "One hard pull: it holds"},
      {src: m("sh096.webp"), video: m("sh096.mp4"), caption: "The quay, one ferry"},
    ]},

    {kind: "heading", text: "Finals that keep the draft"},
    {kind: "text", text: "Until this film, Render final rolled the shot again. You approved a draft and got a different picture. Now a final is redrawn at 1920 from the accepted draft's own latents, so it keeps the framing, the light and the pose you said yes to, and only gains detail."},
    {kind: "figure", src: m("final-rerolled.webp"), alt: "Draft and final of the same shot, framed differently", caption: "Before: the draft (left) and the final (right) of the same shot were two different pictures."},
    {kind: "figure", src: m("final-from-draft.webp"), alt: "Draft and final of the same shot, matching", caption: "Now: the final (right) is the draft (left), redrawn."},

    {kind: "heading", text: "One click to the grade, then sound"},
    {kind: "text", text: "Finish, in the project menu, measures every shot and nudges each toward the most typical one while it keeps its own light. Then it lays a look on top and adds a soft finish, a little halation and fine grain. It never makes a shadow deeper or a colour stronger than the shot was rendered. Nothing in the film was graded by hand."},
    {kind: "figure", src: m("finish.webp"), alt: "The same frame before and after Finish", caption: "As rendered (left) and after Finish (right)."},
    {kind: "text", text: "The sound came last. The shots' own sound is used as effects. A storm bed is muffled inside the wheelhouse and calms into the harbour. A low drone moves to a minor third at the turn and resolves to major at the quay. The mix sits at −14 LUFS."},

    {kind: "heading", text: "What it still teaches us"},
    {kind: "text", text: "Wide shots want four to five seconds, and most clips here are three, so some wides end before the eye has settled. Version 12 gave the turn five seconds. Making that the default for wides is next on the Film Studio's list."},
    {kind: "heading", text: "The steps, in order"},
    {kind: "steps", items: [
      {title: "Story", text: "beats with no skipped step, three causes for each weak moment, an independent check."},
      {title: "Sheets", text: "one per person and one per thing seen twice."},
      {title: "Plates", text: "one empty plate per place, from the camera's position, with a named lamp."},
      {title: "Shot words", text: "what happens with its light, then the lens, the position and the move."},
      {title: "Drafts", text: "a Standard draft per shot on one seed, checked on five frames."},
      {title: "Finals", text: "accepted drafts redrawn at 1920 from their own latents."},
      {title: "Finish", text: "match, look, soft finish and grain in one click."},
      {title: "Sound", text: "the shots' sound, a bed per place and a quiet score, mixed to −14 LUFS."},
    ]},
    {kind: "links", items: [
      {label: "Storytelling skill", href: "/downloads/cinematic-narrative-engine.zip", download: true},
    ]},
  ],
};

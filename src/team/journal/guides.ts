import {JOURNAL_MEDIA,type JournalPost} from "./types";

const g = (file: string) => `${JOURNAL_MEDIA}/guides/${file}`;

export const CHARACTERS_GUIDE: JournalPost = {
  slug: "characters",
  kind: "Guide",
  date: "11 December 2026",
  title: "Characters: save a person once, use them in every picture",
  lead: "A character keeps one person's look: a name, one line about them and up to sixteen pictures. A 24-second film of two real runs, then how to make one and where it goes.",
  thumb: g("characters-film.webp"),
  blocks: [
    // Source: the promo takes of 11 December 2026, project "Layers film". Her four views came from New view (MiniMax H3 Image edit, 151 s);
    // the new picture is one 47 s Fibo 2.0 image edit run, started from her page with Create character images.
    {kind: "figure", wide: true, src: g("characters-film.webp"), video: g("characters-film.mp4"), film: true, alt: "The Characters film: four pictures of a woman in a yellow jacket are saved as the character Mara, her page opens, Create character images opens Image edit with her pictures in place, one line asks for her by a tall window on a rainy evening with a warm desk lamp, and the new picture of her lands", caption: "Two real runs on this computer. The wait for the picture is cut; its real time is in the film."},
    {kind: "facts", items: [
      {value: "47 s", label: "for the new picture in the film, on our test computer"},
      {value: "16", label: "pictures at most per character"},
      {value: "3", label: "of them go into an image edit, in their saved order"},
    ]},
    {kind: "figure", wide: true, src: g("characters.webp"), alt: "Mara's page: her line, three actions and her four reference pictures", caption: "Characters › Cast. A character's page: her line, what you can do with her, and the pictures she was made from."},
    {kind: "heading", text: "Making one"},
    {kind: "steps", items: [
      {title: "New character", text: "a name, and if you like one line about who this is."},
      {title: "Reference images", text: "tick the pictures of this person, from the project or shared ones. They are locked once the character is made, so pick the ones you want to keep."},
      {title: "Create character", text: "saves her. Her page opens with the pictures in the order you ticked them."},
    ]},
    {kind: "heading", text: "Using one"},
    {kind: "text", text: "Create character images opens Image edit with her pictures already in place. The first is the picture to edit, @1; the next two are references, @2 and @3. Write @1 in the prompt for her and describe only the scene. A character with more than three pictures uses the first three."},
    {kind: "text", text: "Make scenes opens Scenes with her already in the cast. A voice saved for her plays on her page and can be synced to the Film Studio from there."},
    {kind: "heading", text: "Worth knowing"},
    {kind: "list", items: [
      "Pictures from several sides keep her look best. New view turns one picture into four.",
      "The first picture you tick is the one edits start from: make it the clearest view of her face.",
      "Remove from cast takes her out of the list; the pictures stay in the library.",
    ]},
    {kind: "links", items: [{label: "Views, frames and sound: four views from one picture", href: "#home/journal/views-frames-sound"}]},
  ],
};

export const FILM_STUDIO_GUIDE: JournalPost = {
  slug: "film-studio",
  kind: "Guide",
  date: "11 December 2026",
  title: "Making a film in the Film Studio",
  lead: "The Film Studio is where a whole film comes together: clips on a timeline, references on the left, the project's look on the right. It opens with a 32-second film of one real pass, then the order of work that gives us the best films, and what each step does.",
  thumb: g("film-studio-film.webp"),
  blocks: [
    // Source: the promo take of 11 December 2026, project "Layers film", Clip 2, a 106 s Standard draft (HyperFlow H3 Flash) whose start picture MiniMax H3 Image drew from her reference.
    {kind: "figure", wide: true, src: g("film-studio-film.webp"), video: g("film-studio-film.mp4"), film: true, alt: "The Film Studio film: a picture of a woman in a yellow jacket is added as a reference, a clip is imported, a new clip is written as @Person 1 leans back in the armchair and smiles, set to 3 seconds and rendered as a draft, the cut plays, the Export dialog opens, and the draft plays large: the same woman in her yellow jacket smiling in window light", caption: "One pass, start to finish. The recording is real; the wait for the draft is cut, and its real time is in the film."},
    {kind: "figure", wide: true, src: g("film-studio.webp"), alt: "The Film Studio: clips and references on the left, the picture in the middle, the project's look on the right, the timeline below", caption: "A test project in the Film Studio. Boards, drafts and finals sit on the same timeline, and the label on each clip says which it is."},
    {kind: "text", text: "Every clip on the timeline is a shot. It has a prompt, a cast taken from the references, a length and its takes. The Film Studio runs on the local HyperFlow worker, so drafts and finals render on your own graphics card."},
    {kind: "heading", text: "The order that works"},
    {kind: "steps", items: [
      {title: "Storyboard", text: "Generate › Storyboard sketches every clip from its words. It takes seconds and shows a gap in the story before you spend minutes on a render."},
      {title: "References", text: "Add people, places and props. A person is one sheet in three views, a place is an empty plate from the camera's position, and anything seen in two shots gets its own sheet."},
      {title: "Shot words", text: "Two lines per clip: what happens, then the camera. Write @Name for a reference, and name only what the shot shows. A person keeps the face, hair and clothes of their picture; describe them only to change something."},
      {title: "Render all drafts", text: "Each clip becomes a Standard draft. Check each one to its last frame, and rewrite a clip and draft it again rather than hoping the final fixes it."},
      {title: "Render all finals", text: "Finals start from the accepted drafts and keep their picture."},
      {title: "Export", text: "The film is exported with Finish applied and the sound mixed."},
    ]},
    {kind: "heading", text: "Drafts you can judge"},
    {kind: "text", text: "Render draft makes a Standard draft by default. The clip is drawn at about 1024 pixels, enlarged by MiniMax's latent upscaler, and the last stretch is redrawn at 1472 × 832. On an RTX 4090 a short clip takes 75 to 95 seconds. Small and Medium are still there for quicker previews, under Project › sizes."},
    {kind: "heading", text: "Finals keep the draft"},
    {kind: "text", text: "A final redraws the accepted draft at 1920 × 1088 from the draft's own latents, so it keeps what you approved and gains detail. On the same card a final takes about three to three and a half minutes. If a clip is too long for the card at final size, the Film Studio says so when you plan the render and names the longest length that fits. It no longer starts and fails."},
    {kind: "heading", text: "The look, the colour card and the grade"},
    {kind: "text", text: "The Project panel holds the look for every clip (\"Live-action, cinematic\") and a colour card. The colour card picks one of five approaches: one colour rules, two colours clash, colour follows the story, natural light, or contrast and texture. It also holds the light and the main colour. Every prompt gets the card, and Finish reads it."},
    {kind: "text", text: "Finish measures every shot and nudges each toward the most typical one while it keeps its own light. It lays a look on top and adds a soft finish and grain. The house looks are Natural, Night, Golden and Faded, and Grade also takes your own .cube."},
    {kind: "heading", text: "Footage you already have"},
    {kind: "text", text: "Imported footage, or a clip sent over from the app's video tools, can become a shot: select it and choose Edit as a shot. It gets a prompt and a cast. The render starts on the footage's own first frame, so the cut stays where it was, and the footage stays as a take you can switch back to."},
    {kind: "heading", text: "Worth knowing"},
    {kind: "list", items: [
      "Keep one seed for the whole film once it works. Clips then share a look.",
      "Plan close-ups the model renders well between the wides: eyes, hands on a material, water, rust, a lamp.",
      "Wide shots want four to five seconds. Three-second wides end before the eye has settled.",
      "Nobody handles their own clothing on screen. The garment is already as it should be.",
    ]},
    {kind: "links", items: [{label: "The Last Crossing, made this way", href: "#home/journal/the-last-crossing"}]},
  ],
};

export const EFFECTS_GUIDE: JournalPost = {
  slug: "film-studio-effects",
  kind: "Guide",
  date: "29 November 2026",
  title: "Transitions and fades: the Film Studio's Effects panel",
  lead: "Eight standard effects, dragged onto the timeline. On a cut they become a transition, and on a free clip edge a fade. The preview and the export use the same list, so what you see is what you get.",
  thumb: g("effects.webp"),
  blocks: [
    {kind: "figure", wide: true, src: g("effects.webp"), alt: "The Effects panel under References, and the timeline with transitions on its cuts", caption: "The Effects panel sits under References. Applied transitions show their length on the cut."},
    {kind: "heading", text: "The eight effects"},
    {kind: "list", items: [
      "Dissolve: Cross dissolve, Dip to black, Dip to white, Blur dissolve.",
      "Motion: Wipe, Slide, Zoom in, Iris.",
    ]},
    {kind: "heading", text: "Where you drop it decides what it does"},
    {kind: "steps", items: [
      {title: "On a cut", text: "between two clips, the effect is a transition. The two clips overlap for the effect's length."},
      {title: "On a free edge", text: "the start or end of the film, or a clip after a gap. The effect is a fade from or to black, or white for Dip to white, and the sound fades with the picture."},
      {title: "A click", text: "on an effect puts it on the cut at the playhead, with no dragging."},
    ]},
    {kind: "text", text: "Each applied effect has a handle that sets its length. The × removes it. A fade never runs longer than its clip."},
    {kind: "heading", text: "Same in the preview and the export"},
    {kind: "text", text: "The panel, the preview and the export share one list of effects. On export, transitions are rendered with ffmpeg's xfade and edge fades with fade and afade, so the film you export cuts and fades where the preview did. Sounds and VFX that sit on a clip move with it when the cut changes."},
    {kind: "text", text: "A transition overlaps two clips, so it takes time from both. Give a clip a few spare frames at the end you join, or the transition eats into the action."},
    {kind: "links", items: [{label: "Making a film in the Film Studio", href: "#home/journal/film-studio"}]},
  ],
};

/* Updated 11 December 2026 with a short film of one real run: the start picture, "She walks over to the armchair and
   sits down.", 3 s, Generate. Run c8a7f31c, pi-H3 on this computer, 1024 x 576 with sound, 53 s from the press. */
export const CREATE_VIDEO_GUIDE: JournalPost = {
  slug: "create-video",
  kind: "Guide",
  date: "11 December 2026",
  title: "Create Video: a clip from a few words or a picture",
  lead: "Drop in a picture, say what should happen, pick a length, press Generate. A 33-second film of one real run, what each control on the panel does, and what we do to get a good clip on the first try.",
  thumb: g("create-video-film.webp"),
  blocks: [
    {kind: "figure", wide: true, src: g("create-video-film.webp"), video: g("create-video-film.mp4"), film: true, alt: "The Create Video film: a picture of a woman in a yellow jacket beside an armchair is dropped into Start image, the prompt She walks over to the armchair and sits down is typed, the length is dragged from 5 to 3 seconds, Generate is pressed, and the clip plays: she walks to the chair and sits down", caption: "One run, start to finish. The recording is real; the wait for the clip is cut, and its real time is in the film."},
    {kind: "facts", items: [
      {value: "53 s", label: "for the 3 second clip in the film, on our test computer"},
      {value: "1 line", label: "of prompt: what happens, nothing else"},
      {value: "1–10 s", label: "length, on one slider"},
    ]},
    {kind: "figure", wide: true, src: g("create-video.webp"), alt: "Create Video: the panel on the left with the workflow, start image, prompt and settings, and the results on the right", caption: "Video › Create Video. The panel on the left; your clips appear on the right by day."},
    {kind: "heading", text: "The panel, top to bottom"},
    {kind: "steps", items: [
      {title: "Workflow", text: "the card at the top names the model and where it runs. Change picks another one that works on this computer or in the cloud."},
      {title: "Start image", text: "optional. Drop, paste or choose a picture from the library. With a picture the model keeps its look; without one it starts from the words."},
      {title: "Prompt", text: "what happens, then the camera. With a start picture the prompt is a switch: off lets the picture move by itself, on lets you say what happens. Enhance prompt rewrites a short idea into a full shot description you can still edit."},
      {title: "Size and length", text: "the two small choices under the prompt, for example Landscape and 5 s. The length is a slider from 1 to 10 seconds."},
      {title: "Upscale, sound and steps", text: "Upscale adds a finish pass after the clip. Sound turns the model's own audio on or off. Steps trade speed for detail."},
      {title: "Advanced settings", text: "seed, worker and model switches, summarised in one row. Edit in nodes opens the same graph in the node editor."},
      {title: "Generate", text: "starts the run and shows an estimate. The clip appears in the results while it renders."},
    ]},
    {kind: "heading", text: "Where it runs"},
    {kind: "text", text: "Run on, in the account menu (on a phone under More), chooses between this computer, through your ComfyUI, and Comfy Cloud on your own credits. Locally, pi-H3 turns a picture into a clip with sound. On an RTX 4090 the three-second clip in the film took 53 seconds at 1024 × 576; a finish pass adds a few minutes. Your card, the length and the size change that."},
    {kind: "heading", text: "What helps"},
    {kind: "list", items: [
      "One physical action per clip, in the present tense.",
      "Give every light a source in the scene: a lamp, a window, the sun on the water.",
      "Name the lens and where the camera stands, and one move or none.",
      "A start picture made with the app's image tools keeps faces and clothes the same across clips.",
    ]},
    {kind: "heading", text: "After the clip"},
    {kind: "text", text: "Hover a result to Recreate it with the same settings, or open the full view to upscale or download it. When a clip should be part of a film, the Film Studio takes it as a shot."},
    {kind: "links", items: [{label: "Open Create Video", href: "#video/create"}]},
  ],
};

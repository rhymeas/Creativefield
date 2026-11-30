import {JOURNAL_MEDIA,type JournalPost} from "./types";

const g = (file: string) => `${JOURNAL_MEDIA}/guides/${file}`;

export const FILM_STUDIO_GUIDE: JournalPost = {
  slug: "film-studio",
  kind: "Guide",
  date: "29 November 2026",
  title: "Making a film in the Film Studio",
  lead: "The Film Studio is where a whole film comes together: clips on a timeline, references on the left, the project's look on the right. This is the order of work that gives us the best films, and what each step does.",
  thumb: g("film-studio.webp"),
  blocks: [
    {kind: "figure", wide: true, src: g("film-studio.webp"), alt: "The Film Studio: clips and references on the left, the picture in the middle, the project's look on the right, the timeline below", caption: "A test project in the Film Studio. Boards, drafts and finals sit on the same timeline, and the label on each clip says which it is."},
    {kind: "text", text: "Every clip on the timeline is a shot. It has a prompt, a cast taken from the references, a length and its takes. The Film Studio runs on the local HyperFlow worker, so drafts and finals render on your own graphics card."},
    {kind: "heading", text: "The order that works"},
    {kind: "steps", items: [
      {title: "Storyboard", text: "Generate › Storyboard sketches every clip from its words. It takes seconds and shows a gap in the story before you spend minutes on a render."},
      {title: "References", text: "Add people, places and props. A person is one sheet in three views, a place is an empty plate from the camera's position, and anything seen in two shots gets its own sheet."},
      {title: "Shot words", text: "Two lines per clip: what happens, then the camera. Write @Name for a reference, and name only what the shot shows."},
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

export const CREATE_VIDEO_GUIDE: JournalPost = {
  slug: "create-video",
  kind: "Guide",
  date: "29 November 2026",
  title: "Create Video: a clip from a few words or a picture",
  lead: "Write what should happen, add a picture if you have one, press Generate. What each control on the panel does, and what we do to get a good clip on the first try.",
  thumb: g("create-video.webp"),
  blocks: [
    {kind: "figure", wide: true, src: g("create-video.webp"), alt: "Create Video: the panel on the left with the workflow, start image, prompt and settings, and the results on the right", caption: "Video › Create Video. The panel on the left; your clips appear on the right by day."},
    {kind: "heading", text: "The panel, top to bottom"},
    {kind: "steps", items: [
      {title: "Workflow", text: "the card at the top names the model and where it runs. Change picks another one that works on this computer or in the cloud."},
      {title: "Start image", text: "optional. Drop, paste or choose a picture from the library. With a picture the model keeps its look; without one it starts from the words."},
      {title: "Prompt", text: "what happens, then the camera. Enhance prompt rewrites a short idea into a full shot description you can still edit."},
      {title: "Size and length", text: "the two small choices under the prompt, for example 1024 × 576 and 5 s."},
      {title: "Upscale, sound and steps", text: "Upscale adds a finish pass after the clip. Sound turns the model's own audio on or off. Steps trade speed for detail."},
      {title: "Advanced settings", text: "seed, worker and model switches, summarised in one row. Edit in nodes opens the same graph in the node editor."},
      {title: "Generate", text: "starts the run and shows an estimate. The clip appears in the results while it renders."},
    ]},
    {kind: "heading", text: "Where it runs"},
    {kind: "text", text: "Run on, in the top bar, chooses between this computer, through your ComfyUI, and Comfy Cloud on your own credits. Locally, HyperFlow H3 Flash makes the clip with sound. On an RTX 4090 we measured about three minutes for a three-second clip with its upscale finish. Your card, the length and the size change that."},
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

import {JOURNAL_MEDIA,type JournalPost} from "./types";

const m = (file: string) => `${JOURNAL_MEDIA}/image-model-bakeoff/${file}`;

/* Empirical five-genre bake-off of the locally installed open image models on one RTX 4090,
   plus the low-res U3 + ChromaLock upscale comparison. Every image shown on this page was rendered in the app. */
export const IMAGE_MODEL_BAKEOFF: JournalPost = {
  slug: "local-image-model-bakeoff",
  kind: "Case study",
  date: "3 December 2026",
  title: "Five local image models, five real tasks, one graphics card",
  lead: "Instead of guessing from leaderboards, we ran the same five studio jobs—character wardrobe swap, prop material transfer, room relighting, multi-reference compositing, and 1 MP text-to-image drafts—across five locally installed models on one RTX 4090. Two open models handle almost every everyday job (FLUX 3 Klein and Fibo 2.0 Edit Turbo), paired with MiniMax H3 + ChromaLock strictly for 2K–20 MP upscaling.",
  thumb: m("thumb.webp"),
  blocks: [
    {kind: "facts", items: [
      {value: "5", label: "studio tasks tested side by side"},
      {value: "5", label: "local models (FLUX 3, Fibo 2.0, Qwen 2.1, Z-Image, MiniMax H3)"},
      {value: "7.5–30 s", label: "per 1 MP draft (H3 at its 4 MP minimum)"},
      {value: "3 models", label: "wired cleanly into Canvas routing"},
    ]},

    {kind: "text", text: "CreativeField ships with several open image models installed side by side, and choosing which one powers each button on the canvas kept turning into guesswork. So we ran every model through the exact same compiled graphs, seeds, and prompts on one local 24 GB card, unloading models between families to keep timings honest. MOSS-Image SFT was left out because its weights are not installed locally."},

    {kind: "heading", text: "The short version: a lean three-model Canvas core"},
    {kind: "list", items: [
      "FLUX 3 Klein is the fast workhorse (8.2 to 15.7 s): fastest on T2I drafts, Try-On garment swaps across multi-panel character turnarounds, and multi-reference placement.",
      "Fibo 2.0 Edit Turbo (briaai/Fibo-2.0-edit-turbo, 8B, 4 steps) is the most consistent image editor overall (20 to 30 s): clear #1 on organic material transfers and realistic sunlight relighting without artificial colour washes.",
      "Why Fibo takes ~20–30 s despite 4-step Turbo sampling: almost all of that time sits in the Qwen3-VL-8B prompt enhancer rewriting inputs into structured JSON. Disabling the enhancer on simple single-image edits cuts latency sharply while keeping 4-step quality; keep it enabled for multi-reference swaps.",
      "Qwen Image 2.1 stays installed as a solid fallback (and fastest raw T2I at 7.45 s), while MiniMax H3 is reserved strictly for 2K to 20 MP upscaling and low-res restoration with ChromaLock—avoiding its 1 MP edit hallucinations.",
    ]},

    {kind: "heading", text: "1. Character outfit on a turnaround sheet"},
    {kind: "figure", wide: true, src: m("genre-1-character.webp"), alt: "Three-panel character turnaround and coat reference compared across FLUX 3 Klein (15.69s), Qwen 2.1 (19.13s), Fibo 2.0 (29.09s), and MiniMax H3 4MP (30.39s)", caption: "Original 3-panel turnaround (@1) + camel field coat (@2). Top row: full sheet; bottom row: face and lapel close-up. FLUX 3 Klein wins on speed (15.69 s) and layout fidelity."},
    {kind: "quote", label: "Prompt", text: "change @Image 1 her navy pea coat to the camel-brown field coat @Image 2, keep her face, short grey hair, cream cable-knit sweater, dark trousers, 3-panel turnaround layout and grey studio background unchanged"},
    {kind: "text", text: "FLUX 3 Klein swapped only the navy pea coat to the camel field coat across all three views—portrait close-up, three-quarter front, and back—in 15.69 seconds without drifting her face or knitted sweater. Qwen 2.1 (19.13 s) and Fibo 2.0 (29.09 s) nailed the coat cut and texture too, yet both replaced the tight portrait crop in the first panel with another standing view. Try-On blocks on the canvas now route to FLUX 3 Klein first."},

    {kind: "heading", text: "2. Prop and product material transfer"},
    {kind: "figure", wide: true, src: m("genre-2-prop.webp"), alt: "Table lamp shade turned into pleated leather from the cognac armchair reference across Fibo 2.0 (21.23s), FLUX 3 Klein (15.72s), Qwen 2.1 (16.57s), and MiniMax H3 4MP (25.68s)", caption: "Lamp (@1) + cognac leather armchair (@2). Bottom row: 1:1 shade texture. Fibo 2.0 captures real distressed leather creases and trim."},
    {kind: "quote", label: "Prompt", text: "Make the shade of @Image 1 pleated leather like the armchair leather in @Image 2; keep the lamp shape, black base, warm glow and studio background"},
    {kind: "text", text: "Fibo 2.0 (21.23 s) takes clear first place for material transfer: the shade shows authentic worn cognac leather grain, stitched top and bottom rims, and warm light through the interior while keeping the matte black base unchanged. FLUX 3 Klein (15.72 s) is a close, faster runner-up with tighter uniform pleats. Qwen 2.1 (16.57 s) added vertical pleats cleanly but left the shade beige linen instead of brown leather."},

    {kind: "heading", text: "3. Room and lighting relight"},
    {kind: "figure", wide: true, src: m("genre-3-relight.webp"), alt: "Leather armchair room relit to golden-hour sunset across FLUX 3 Relight (11.07s), Fibo 2.0 (20.13s), Qwen 2.1 (18.58s), and MiniMax H3 4MP (21.87s)", caption: "Sunset key from the left window. Fibo 2.0 produces the most natural golden-hour light without tinting the walls synthetic blue."},
    {kind: "quote", label: "Prompt", text: "Relight this room into warm sunset golden hour with long warm sunlight shafts streaming from the left window and soft cool blue shadows on the right wall. Keep the leather armchair, room architecture, window, and framing identical."},
    {kind: "text", text: "Fibo 2.0 Edit Turbo (20.13 s) looks the most realistic and photometrically consistent: warm low-angle sunlight spills naturally across the leather grain and painted walls while the room keeps its real neutral palette. By contrast, FLUX 3 Relight (11.07 s), Qwen 2.1 (18.58 s), and especially MiniMax H3 (21.87 s) took the phrase 'cool blue shadows' too literally—painting an unnatural blue cast across the right wall that altered the character of the room."},

    {kind: "heading", text: "4. Multi-reference scene compositing"},
    {kind: "figure", wide: true, src: m("genre-4-composite.webp"), alt: "Glowing table lamp placed next to the leather armchair on an oak side table across FLUX 3 Klein (14.72s), Fibo 2.0 (30.44s), Qwen 2.1 (14.92s), and MiniMax H3 4MP (25.38s)", caption: "Room (@1) + glowing lamp (@2). FLUX 3 Klein and Qwen 2.1 scale and place one realistic side table cleanly; MiniMax H3 hallucinates a second table."},
    {kind: "quote", label: "Prompt", text: "Place the glowing table lamp from @Image 2 onto a small round oak side table next to the brown leather armchair in @Image 1, matching the natural room lighting and soft floor shadow"},
    {kind: "text", text: "FLUX 3 Klein (14.72 s) placed the lamp at true furniture scale behind the left armrest on a solid round oak pedestal table with realistic contact shadows and zero alteration to the chair or balcony. Qwen 2.1 (14.92 s) came in a very close second on the front right side. Fibo 2.0 (30.44 s) oversized the lamp slightly relative to the chair while keeping lighting natural, whereas MiniMax H3 (25.38 s) invented two separate side tables."},

    {kind: "heading", text: "5. 1 MP text-to-image draft"},
    {kind: "figure", wide: true, src: m("genre-5-t2i.webp"), alt: "Ceramic coffee mug and brass espresso spoon on travertine marble in morning light across FLUX 3 Klein (8.18s), Z-Image Turbo (16.35s), Qwen 2.1 (7.45s), and MiniMax H3 4MP (19.20s)", caption: "1 MP drafts (H3 at 4 MP) plus 1:1 center detail. FLUX 3 Klein delivers natural caustics and marble grain in 8.18 s."},
    {kind: "quote", label: "Prompt", text: "Editorial 35mm film photograph of a Scandinavian minimalist ceramic coffee mug and a brass espresso spoon on a travertine marble kitchen counter, morning window light casting crisp caustic shadows, subtle film grain, shallow depth of field"},
    {kind: "text", text: "FLUX 3 Klein (8.18 s) won on lighting texture and depth—sharp window-frame caustic patterns across the mug, coffee crema inside, and natural marble veining. Qwen 2.1 (7.45 s) was the fastest render of the whole test with authentic speckled stoneware ceramic. Z-Image Turbo (16.35 s) produced a flatter, softer mug in double the time, and MiniMax H3 (19.20 s) looked slightly synthetic at edit draft stage."},

    {kind: "heading", text: "Bonus: 4x low-res upscale without eye-colour drift"},
    {kind: "figure", wide: true, src: m("upscale-chromalock.webp"), alt: "Low-resolution 240x360 portrait upscaled 4x to 960x1440 comparing MiniMax H3 U3 Raw, H3 U3 + ChromaLock (18.98s), and SeedVR2 3B (5.26s)", caption: "240 × 360 low-res portrait upscaled 4× (400 % eye strip, 1:1 face, 1:1 knitwear). U3 + ChromaLock keeps fine hair and locks skin/iris hue to the source."},
    {kind: "text", text: "When restoring tiny or heavily compressed images, partial latent-init passes in MiniMax H3 below sigma 1.0 bake low-res blur directly into the image—there is no helpful middle sigma slider when the source grid itself is soft. Running the full 6-step U3 ref-anchored restore creates real pores, eyelashes, and hair strands, while a fast CPU pass of frequency-separated BT.601 YCbCr ChromaLock copies only the low-frequency colour balance back from the original onto the sharpened result. It locks iris pigment and skin warmth without softening edges, avoiding the halftone skin speckles of 1-step SeedVR2 3B (5.26 s). Full-image ChromaLock is live automatically for every CreativeField canvas upscale."},

    {kind: "links", items: [
      {label: "Open standalone HTML report", href: "/examples/journal/image-model-bakeoff/report.html", external: true},
      {label: "Open Canvas mode", href: "#canvas"},
      {label: "Canvas mode release notes", href: "#home/journal/canvas-mode"},
    ]},
  ],
};

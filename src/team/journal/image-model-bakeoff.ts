import {JOURNAL_MEDIA,type JournalPost} from "./types";

const m = (file: string) => `${JOURNAL_MEDIA}/image-model-bakeoff/${file}`;

/* Empirical five-genre bake-off of the locally installed open image models on one RTX 4090,
   plus the low-res U3 + ChromaLock upscale comparison. Every image shown on this page was rendered in the app. */
export const IMAGE_MODEL_BAKEOFF: JournalPost = {
  slug: "local-image-model-bakeoff",
  kind: "Case study",
  date: "3 December 2026",
  title: "Five local image models, five real tasks, one graphics card",
  lead: "Instead of guessing from leaderboards, we ran the same five studio jobs—character wardrobe swap, prop material transfer, room relighting, multi-reference compositing, and 1 MP text-to-image drafts—across five locally installed models on one RTX 4090. No single model wins everything, and a lean three-model core beats keeping five checkpoints around.",
  thumb: m("thumb.webp"),
  blocks: [
    {kind: "facts", items: [
      {value: "5", label: "studio tasks tested side by side"},
      {value: "5", label: "local models (FLUX 3, Qwen 2.1, Fibo 2.0, Z-Image, MiniMax H3)"},
      {value: "7.5–30 s", label: "per 1 MP draft (H3 at its 4 MP minimum)"},
      {value: "3 models", label: "cover 100 % of real studio routing"},
    ]},

    {kind: "text", text: "CreativeField ships with several open image models installed side by side, and choosing which one should power each button on the canvas kept turning into guesswork. So we ran every model through the exact same compiled graphs, seeds and prompts on one local 24 GB card, unloading models between families to keep timings honest. MOSS-Image SFT was left out because its weights are not installed locally."},

    {kind: "heading", text: "The short version: three models cover everything"},
    {kind: "list", items: [
      "FLUX 3 Klein is the everyday workhorse (8.2 to 15.7 s): fastest or tied on drafts, character sheets, and multi-reference placement, and a reliable second on materials and relighting.",
      "Fibo 2.0 is the prop and material specialist (21.2 s): nothing else matched its distressed leather patina and stitching on an object while leaving the studio lamp untouched.",
      "Qwen Image 2.1 is the relighting specialist (18.6 s) and fastest T2I draft (7.5 s): strongest sunset atmosphere and wall shadows, though it missed target colour on the leather shade test.",
      "MiniMax H3 should stay strictly on 2K to 4K+ final refine and low-res restoration: at edit stage with multiple references it over-saturates relights or hallucinates extra furniture, whereas its 6-step U3 restore with ChromaLock beats dedicated super-resolution on fine hair and natural eye colour.",
    ]},

    {kind: "heading", text: "1. Character outfit on a turnaround sheet"},
    {kind: "figure", wide: true, src: m("genre-1-character.webp"), alt: "Three-panel character turnaround and coat reference compared across FLUX 3 Klein (15.69s), Qwen 2.1 (19.13s), Fibo 2.0 (29.09s), and MiniMax H3 4MP (30.39s)", caption: "Original 3-panel turnaround (@1) + camel field coat (@2). Top row: full sheet; bottom row: face and lapel close-up. FLUX 3 Klein wins on speed (15.69 s) and layout fidelity."},
    {kind: "quote", label: "Prompt", text: "change @Image 1 her navy pea coat to the camel-brown field coat @Image 2, keep her face, short grey hair, cream cable-knit sweater, dark trousers, 3-panel turnaround layout and grey studio background unchanged"},
    {kind: "text", text: "FLUX 3 Klein swapped only the navy pea coat to the camel field coat across all three views—portrait close-up, three-quarter front, and back—in 15.69 seconds without drifting her face or knitted sweater. Qwen 2.1 (19.13 s) and Fibo 2.0 (29.09 s) nailed the coat material too, yet both lost the tight portrait framing in the first panel and turned it into a second full-body shot. MiniMax H3 held the three-panel layout at 4 MP in 30.39 s here, though on mismatched photo ratios it can still copy too much of reference 2."},

    {kind: "heading", text: "2. Prop and product material transfer"},
    {kind: "figure", wide: true, src: m("genre-2-prop.webp"), alt: "Table lamp shade turned into pleated leather from the cognac armchair reference across Fibo 2.0 (21.23s), FLUX 3 Klein (15.72s), Qwen 2.1 (16.57s), and MiniMax H3 4MP (25.68s)", caption: "Lamp (@1) + cognac leather armchair (@2). Bottom row: 1:1 shade texture. Fibo 2.0 captures real distressed leather creases and trim."},
    {kind: "quote", label: "Prompt", text: "Make the shade of @Image 1 pleated leather like the armchair leather in @Image 2; keep the lamp shape, black base, warm glow and studio background"},
    {kind: "text", text: "Fibo 2.0 (21.23 s) takes clear first place for material transfer: the shade shows authentic worn cognac leather grain, stitched top and bottom rims, and warm light through the interior while keeping the matte black base unchanged. FLUX 3 Klein (15.72 s) is a close, faster runner-up with tighter uniform pleats. Qwen 2.1 (16.57 s) added vertical pleats cleanly but left the shade beige linen instead of brown leather."},

    {kind: "heading", text: "3. Room and lighting relight"},
    {kind: "figure", wide: true, src: m("genre-3-relight.webp"), alt: "Leather armchair room relit to golden-hour sunset with cool shadows across FLUX 3 Relight (11.07s), Fibo 2.0 (20.13s), Qwen 2.1 (18.58s), and MiniMax H3 4MP (21.87s)", caption: "Sunset key from the left window with cool blue shadow on the right wall. Qwen 2.1 delivers the cleanest window atmosphere and wall gradient."},
    {kind: "quote", label: "Prompt", text: "Relight this room into warm sunset golden hour with long warm sunlight shafts streaming from the left window and soft cool blue shadows on the right wall. Keep the leather armchair, room architecture, window, and framing identical."},
    {kind: "text", text: "Qwen 2.1 (18.58 s) builds a believable warm sunset outside the window, pulls golden light beams across the leather chair and concrete floor, and leaves the right wall in cool blue-grey shadow. FLUX 3 Relight (11.07 s) hits the warm/cool split cleanly in almost half the time, just less dramatic at the window. Fibo 2.0 (20.13 s) put orange sun straight onto the right wall instead of cool shadow, and MiniMax H3 (21.87 s) painted the shadow wall over-saturated electric blue."},

    {kind: "heading", text: "4. Multi-reference scene compositing"},
    {kind: "figure", wide: true, src: m("genre-4-composite.webp"), alt: "Glowing table lamp placed next to the leather armchair on an oak side table across FLUX 3 Klein (14.72s), Fibo 2.0 (30.44s), Qwen 2.1 (14.92s), and MiniMax H3 4MP (25.38s)", caption: "Room (@1) + glowing lamp (@2). FLUX 3 Klein and Qwen 2.1 scale and place one realistic side table cleanly; MiniMax H3 hallucinates a second table."},
    {kind: "quote", label: "Prompt", text: "Place the glowing table lamp from @Image 2 onto a small round oak side table next to the brown leather armchair in @Image 1, matching the natural room lighting and soft floor shadow"},
    {kind: "text", text: "FLUX 3 Klein (14.72 s) placed the lamp at true furniture scale behind the left armrest on a solid round oak pedestal table with realistic contact shadows and zero alteration to the chair or balcony. Qwen 2.1 (14.92 s) came in a very close second on the front right side. Fibo 2.0 (30.44 s) oversized the lamp relative to the chair, while MiniMax H3 (25.38 s) invented two separate side tables."},

    {kind: "heading", text: "5. 1 MP text-to-image draft"},
    {kind: "figure", wide: true, src: m("genre-5-t2i.webp"), alt: "Ceramic coffee mug and brass espresso spoon on travertine marble in morning light across FLUX 3 Klein (8.18s), Z-Image Turbo (16.35s), Qwen 2.1 (7.45s), and MiniMax H3 4MP (19.20s)", caption: "1 MP drafts (H3 at 4 MP) plus 1:1 center detail. FLUX 3 Klein delivers natural caustics and marble grain in 8.18 s."},
    {kind: "quote", label: "Prompt", text: "Editorial 35mm film photograph of a Scandinavian minimalist ceramic coffee mug and a brass espresso spoon on a travertine marble kitchen counter, morning window light casting crisp caustic shadows, subtle film grain, shallow depth of field"},
    {kind: "text", text: "FLUX 3 Klein (8.18 s) won on lighting texture and depth—sharp window-frame caustic patterns across the mug, coffee crema inside, and natural marble veining. Qwen 2.1 (7.45 s) was the fastest render of the whole test with authentic speckled stoneware ceramic. Z-Image Turbo (16.35 s) produced a flatter, softer mug in double the time, and MiniMax H3 (19.20 s) looked slightly synthetic at edit draft stage."},

    {kind: "heading", text: "Bonus: 4x low-res upscale without eye-colour drift"},
    {kind: "figure", wide: true, src: m("upscale-chromalock.webp"), alt: "Low-resolution 240x360 portrait upscaled 4x to 960x1440 comparing MiniMax H3 U3 Raw, H3 U3 + ChromaLock (18.98s), and SeedVR2 3B (5.26s)", caption: "240 × 360 low-res portrait upscaled 4× (400 % eye strip, 1:1 face, 1:1 knitwear). U3 + ChromaLock keeps fine hair and locks skin/iris hue to the source."},
    {kind: "text", text: "When restoring tiny or heavily compressed images, partial latent-init passes in MiniMax H3 below sigma 1.0 bake low-res blur directly into the image—there is no helpful middle sigma slider when the source grid itself is soft. Running the full 6-step U3 ref-anchored restore creates real pores, eyelashes, and hair strands, while a fast CPU pass of frequency-separated BT.601 YCbCr ChromaLock copies only the low-frequency colour balance back from the original onto the sharpened output. It prevents eye-colour shifts completely without touching edge crispness, and avoids the halftone skin speckles seen in 1-step SeedVR2 3B (5.26 s). Full-image ChromaLock is now live automatically for every CreativeField canvas upscale."},

    {kind: "links", items: [
      {label: "Open standalone HTML report", href: "/examples/journal/image-model-bakeoff/report.html", external: true},
      {label: "Open Canvas mode", href: "#canvas"},
      {label: "Canvas mode release notes", href: "#home/journal/canvas-mode"},
    ]},
  ],
};

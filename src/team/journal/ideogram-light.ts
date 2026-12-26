import {JOURNAL_MEDIA,type JournalPost} from "./types";

const m = (file: string) => `${JOURNAL_MEDIA}/ideogram-light/${file}`;

/* Release notes, 12 December 2026: CreativeField Slim for Ideogram 4.6, called "light" until 12 December (3-bit picture network + 4-bit text model) and the study
   that compared it with full Ideogram 4.6. Every number comes from ideogram-lab results/s15 and m2; the report is on
   Hugging Face (rhymeas/CreativeField-Ideogram-4.6-dev-w3a8-w4a8). Slug and media folder keep the old name so links stay valid. All pictures were made by the two versions; the edit
   inputs are GEdit-Bench photos (MIT), chosen without people or brands. */
export const IDEOGRAM_LIGHT: JournalPost = {
  slug: "ideogram-light",
  kind: "Release notes",
  date: "12 December 2026",
  title: "CreativeField Slim: Ideogram 4.6 on an 8 GB card, and how we checked it is just as good",
  lead: "CreativeField Slim makes Ideogram 4.6 load 10 GB instead of 19 and runs on an ordinary 8 GB graphics card. We tested it against full Ideogram 4.6 on 239 prompts and 165 edits from public test sets, and could not find a difference.",
  thumb: m("thumb.webp"),
  blocks: [
    // Source: ideogram-lab results/m2, the Slim version only, 2 MP, edits from one picture per product.
    {kind: "figure", wide: true, src: m("film.webp"), video: m("film.mp4"), film: true, alt: "White headphones on an oak desk and a white mug on a terrazzo counter, each turned into fur, chunky knit, moss, mirror chrome, glass and marble by CreativeField Slim for Ideogram 4.6", caption: "Every picture here was made with CreativeField Slim, one edit per material."},
    {kind: "facts", items: [
      {value: "10 GB", label: "loaded instead of 19"},
      {value: "6.4 GB", label: "peak on an 8 GB card, 2 MP picture"},
      {value: "404", label: "prompts and edits compared with the original"},
      {value: "42.9 s", label: "for a native 4K picture (original: 56.9 s)"},
    ]},

    {kind: "heading", text: "Two halves, fewer bits"},
    {kind: "text", text: "Ideogram 4.6 has a text model that reads your prompt and a picture network that paints. Both are normally stored with 8 bits per number. CreativeField Slim stores the picture network with 3 bits and the text model with 4. Nothing is downloaded for this: the first run builds the two smaller files from the Ideogram files already on your computer, in a few minutes, once."},

    {kind: "heading", text: "How we checked it"},
    {kind: "text", text: "We used the tests other researchers use: 239 prompts from PartiPrompts, 44 of them with written words, and 165 real edit requests from GEdit-Bench, from changing text and colour to removing things. Every prompt and edit ran on both versions with the same random start. Two standard scores rated each picture, and an AI judge compared each pair twice with the sides swapped. The judge does notice a bad edit: an unchanged picture scored 5.2 points lower than a real one."},
    {kind: "figure", wide: true, src: m("s15_differences.webp"), alt: "A chart of seven differences between CreativeField Slim and full Ideogram 4.6, each a dot with a line for its 95 % range; every line crosses zero", caption: "Every difference between Slim and full, with its 95 % range. All of them cross zero."},
    {kind: "figure", wide: true, src: m("s15_create_full_vs_light.webp"), alt: "Ten pairs of pictures from PartiPrompts, full Ideogram 4.6 on the left of each pair and CreativeField Slim on the right: a flag, a painted vase, a tornado, a map, an abstract painting, a sign at a canyon, two raccoon portraits, a shop front, the word START and a printed t-shirt", caption: "Ten of the 239 prompts. Left of each pair: full Ideogram 4.6. Right: Slim."},

    {kind: "heading", text: "What we found"},
    {kind: "list", items: [
      "The judge preferred the Slim picture 12 times, the original 12 times, and saw no difference in 215.",
      "Edits scored 6.84 against 6.86 out of 10.",
      "Written words came out exactly right 61 % of the time, against 64 %. With 44 prompts that is within chance; lettering is where a small loss is most likely.",
      "At 1 megapixel Slim is a second slower; at native 4K it is 14 seconds faster.",
    ]},
    {kind: "figure", wide: true, src: m("s15_gedit_four_routes.webp"), alt: "Six edits from GEdit-Bench, each shown as the input and four results: a fire hydrant turned lavender, a coach rebuilt in wood panels, a festival poster with SUMMER replaced by WINTER, an eagle replaced by a parrot, a TV replaced by a bookshelf and a bear turned to glass", caption: "Six of the 165 edits: the input, full Ideogram, and three smaller versions. C is the one in the app."},

    {kind: "heading", text: "What surprised us"},
    {kind: "text", text: "A text model at 3 bits scored as well on the editing test. In our own tests, though, it got one edit wrong every time: making a dark body copper. Large tests average such cases away, so the app keeps 4 bits. And a shortcut that failed: a small text model trained to imitate the big one matched it 98 % by the numbers, then drew a hair dryer when asked for a vacuum cleaner. That version is retired."},
    {kind: "figure", wide: true, src: m("sheet_mug_s23.webp"), alt: "A white mug drawn by full Ideogram 4.6 and by CreativeField Slim, then turned into fur, knit, chrome, moss, glass and marble by each", caption: "Bold materials on a mug, full on the left, Slim on the right. Mirror chrome failed on both."},

    {kind: "links", items: [
      {label: "The full report, nodes and workflows on Hugging Face", href: "https://huggingface.co/rhymeas/CreativeField-Ideogram-4.6-dev-w3a8-w4a8", external: true},
    ]},
  ],
};

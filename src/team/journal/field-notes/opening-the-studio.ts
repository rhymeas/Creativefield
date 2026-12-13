import {fieldNote} from "./field-note";

export default fieldNote({
  slug: "opening-the-studio",
  kind: "Guide",
  title: "What loads when you open the web studio?",
  lead: "Scroll past a film, hover over the studio link and return to a public example. Each action asks the browser to do a different amount of work.",
  alt: "The public homepage, an animated pointer and a guest studio screen demonstrate the loading sequence.",
  caption: "The pointer is an illustration over captures of the hosted product. Network checks were run separately.",
  blocks: [
    {kind: "heading",text: "A still comes first"},
    {kind: "text",text: "The landing page has a poster before video playback. Clips below the screen can wait. Reduced motion and data-saving settings keep the poster where the page would otherwise play a preview. A journal film starts when you press Play."},
    {kind: "heading",text: "A hint before a click"},
    {kind: "text",text: "Focusing or hovering over the studio link can fetch the studio code early. A keyboard focus followed by a pointer movement should not cause two downloads. Choosing a guest tool opens that tool without another welcome step."},
    {kind: "heading",text: "Why the next visit is different"},
    {kind: "text",text: "The browser can keep versioned scripts and styles, and reuse public examples. A new build changes the file names. The page itself asks for a fresh version so it can find the right files. During our guest checks the examples list loaded once per visit at both desktop and phone sizes."},
    {kind: "links",items: [{href: "#home/journal/your-workspace",label: "See how guest and account spaces differ"}]},
  ],
});

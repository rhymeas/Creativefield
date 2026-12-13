import {fieldNote} from "./field-note";

export default fieldNote({
  slug: "which-version",
  kind: "Release notes",
  title: "Which CreativeField download should I use?",
  lead: "Find the current installer, check a previous version and tell an app download from a source archive.",
  alt: "The desktop download section and archive demonstrate version checks and the difference between source and installer.",
  caption: "The archive is a snapshot. The live list changes as builds are released.",
  blocks: [
    {kind: "heading",text: "Start with the operating system"},
    {kind: "text",text: "Go to the download section and choose the package for your platform. Use the standard installer for a normal setup. If a portable build is offered and you know you need a self-contained folder, use that option. Check the version printed beside it before opening the file."},
    {kind: "heading",text: "When an older version matters"},
    {kind: "text",text: "Open Previous versions and look for the release date and version you used. Older entries may offer only source. A source archive contains code for building the app. It is not a substitute for an installer. Back up important projects before changing versions."},
    {kind: "heading",text: "How a release reaches the page"},
    {kind: "text",text: "The release process checks version labels, package metadata and the update record against a single candidate. The public copy goes through its own scan and browser checks. Publishing source does not automatically promote a new desktop installer. This series did not change the desktop release."},
    {kind: "links",items: [{href: "#home/journal/opening-the-studio",label: "How the browser finds a new build"},{href: "#home/journal/one-workflow",label: "How one reader can serve a portrait and a film"}]},
  ],
});

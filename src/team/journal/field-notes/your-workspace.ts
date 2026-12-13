import {fieldNote} from "./field-note";

export default fieldNote({
  slug: "your-workspace",
  kind: "Work in progress",
  title: "What belongs to a guest workspace?",
  lead: "The guest studio is available today. This preview shows how a future sign-in can return you to a separate workspace and keep activity sharing optional.",
  alt: "An account preview shows the sign-in dialog, separated spaces and privacy controls.",
  caption: "Preview from a configured test environment. Public account sign-in is not active.",
  blocks: [
    {kind: "heading",text: "Two places to work"},
    {kind: "text",text: "A guest session starts without an account. In the account build, signing in opens the workspace tied to that identity. It does not silently collect the files sitting in the guest session. If a project matters, keep an independent copy of its files."},
    {kind: "heading",text: "What sharing means"},
    {kind: "text",text: "The preview has a separate choice for product activity. With sharing enabled, it can include daily studio sections and counts of recent run outcomes. The report excludes prompts and project files. Turning sharing off clears that activity. A profile export contains account records and roles. It is separate from a project backup."},
    {kind: "heading",text: "What remains to be connected"},
    {kind: "text",text: "The profile, recovery and session flows have been exercised in a test setup. The public service still needs a dedicated identity provider and a live sign-in check. Cloud jobs, purchasing and a credit balance are outside this preview."},
    {kind: "status",works: ["Guest access on the hosted site","Profile, recovery and privacy controls in a test environment"],open: ["Dedicated identity provider","Live sign-in and recovery verification","Optional cloud services and credits"]},
    {kind: "links",items: [{href: "#home/journal/opening-the-studio",label: "Open the guest studio explained"},{href: "#home/journal/which-version",label: "Which CreativeField download should I use?"}]},
  ],
});

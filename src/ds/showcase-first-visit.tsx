import {useState, type ReactNode} from "react";
import {Github} from "lucide-react";
import {CodeLine,EntryLoading,IconLink,SiteImage,SiteLoop,LinkButton,Meta,SegmentedTabs,Toolbar} from "./index";
import {SiteBand,SiteCard,SiteCards,SiteHistory,SiteFooter,SiteHero,SiteNav,SitePage,SitePost,SitePosts,SiteSection} from "./Site";
import {SiteArticle} from "./SiteArticle";
import {WelcomeDialogDemo} from "./showcase-dialog-demos";
import wordmark from "../assets/creativefield-wordmark.png";

/* What a newcomer sees first, for the #ds showcase: the welcome dialog inside the studio and the landing page
   parts (#home). In its own file so Showcase.tsx does not grow past its size. */

type SectionFrame = (props: {title: string; children: ReactNode}) => ReactNode;

export function FirstVisitDemos({Section}: {Section: SectionFrame}) {
  const [filter, setFilter] = useState("All");
  return <>
    <Section title="All tools filters (wrap on phones)">
      <Toolbar>
        <SegmentedTabs quiet large label="Show tools" value={filter} onChange={setFilter}
          items={["All", "Create", "Change", "Upscale", "Film Studio", "3D"].map(id => ({id, label:id}))}/>
      </Toolbar>
    </Section>
    <Section title="Opening the studio"><EntryLoading/></Section>
    <Section title="Welcome dialog (first visit)"><WelcomeDialogDemo/></Section>
    <Section title="Landing page parts (#home, rule 78)"><SiteDemo/></Section>
    <Section title="Journal article (#home/journal, rule 79)"><ArticleDemo/></Section>
  </>;
}

function SiteDemo() {
  const logo = <img src={wordmark} alt="CreativeField"/>;
  return <SitePage>
    <SiteNav brand={logo} brandHref="#ds" links={[{label: "Product", href: "#ds"}, {label: "Workflows", href: "#ds"}]} end={<><IconLink label="GitHub" href="#ds"><Github size={16}/></IconLink><LinkButton variant="primary" href="#ds">Open studio</LinkButton></>}/>
    <SiteHero video="/examples/landing/hero-reel.mp4" poster="/examples/landing/hero-reel.webp" title="Build your world." text="SiteHero: a real film loop inset from the edge, one regular-weight headline over a flat scrim." actions={<><LinkButton variant="primary" href="#ds">Primary</LinkButton><LinkButton variant="secondary" href="#ds">Secondary</LinkButton></>} caption="Where the footage comes from"/>
    <SiteSection title="SiteSection, split" text="The title on the left, one short paragraph on the right. SiteCards alignActions keeps the buttons together even when descriptions wrap.">
      <SiteCards alignActions>
        <SiteCard media={<SiteLoop src="/examples/landing/workbench.mp4" poster="/examples/landing/workbench.webp"/>} title="A card with a loop" text="16:9 media, a title, two lines and one quiet action." action={<LinkButton variant="secondary" href="#ds">Open</LinkButton>}/>
        <SiteCard media={<SiteImage src="/examples/landing/jump.webp"/>} title="A card with a still" text="The picture zooms a little on hover." action={<LinkButton variant="secondary" href="#ds">Open</LinkButton>}/>
        <SiteCard media={<SiteImage src="/examples/landing/kip.webp"/>} title="Three per row" text="One column on a phone." action={<><LinkButton href="#ds">Installer</LinkButton><LinkButton href="#ds">Portable ZIP</LinkButton></>}/>
      </SiteCards>
      <SiteHistory title="Previous versions">
        <SiteHistory title="v1.0.0" date="2026-12-01T12:00:00Z">
          <LinkButton href="#ds">Release notes</LinkButton><LinkButton href="#ds">Source ZIP</LinkButton>
        </SiteHistory>
      </SiteHistory>
    </SiteSection>
    <SiteBand image="/examples/landing/dusk.webp" eyebrow="SiteBand" title="A band over a still." text="The case on the left, links on the right." items={[{label: "A link", text: "One line about it.", href: "#ds"}, {label: "Another link", text: "One line about it.", href: "#ds"}]}><CodeLine>git clone https://example.com/repo.git</CodeLine></SiteBand>
    <SiteSection eyebrow="SitePosts" title="Posts and downloads." text="A picture, the kind, a title, three lines at most and one action.">
      <SitePosts>
        <SitePost thumb="/examples/features/relight.jpg" kind="Image workflow" title="A post" text="Two per row on a desktop, a small thumbnail on a phone." action={<LinkButton variant="secondary" href="#ds">Get the graph</LinkButton>}/>
        <SitePost thumb="/examples/features/angles.jpg" kind="Download" title="Another post" text="The text clamps to three lines."/>
      </SitePosts>
    </SiteSection>
    <SiteSection center title="SiteSection, center" text="One centred statement and one action." action={<LinkButton variant="primary" href="#ds">Open studio</LinkButton>}/>
    <SiteFooter brand={logo} line="SiteFooter: logo, a line, link columns, one legal line." columns={[{title: "Studio", links: [{label: "All tools", href: "#ds"}]}, {title: "Open source", links: [{label: "GitHub", href: "#ds", external: true}]}, {title: "This page", links: [{label: "Product", href: "#ds"}]}]} legal={<Meta parts={["GPL-3.0", "Runs on ComfyUI"]}/>}/>
  </SitePage>;
}

function ArticleDemo() {
  const j = "/examples/journal";
  return <SitePage><SiteArticle kind="Work in progress" state="Work in progress" date="30 November 2026" title="SiteArticle: one reading column" lead="The header holds the kind, a state for unfinished work, the date, the title and the lead. Blocks follow."
    back={<LinkButton variant="ghost" href="#ds">Journal</LinkButton>}
    blocks={[
      {kind: "text", text: "A paragraph in the reading column, at --site-body in secondary grey."},
      {kind: "figure", wide: true, film: true, src: `${j}/workspace-films/canvas-workbench.webp`, video: `${j}/workspace-films/canvas-workbench.mp4`, alt: "A chair in three finishes", caption: "A film waits for Play, even under the pointer."},
      {kind: "facts", items: [{value: "19", label: "shots"}, {value: "49 s", label: "of film"}, {value: "−14 LUFS", label: "mix"}]},
      {kind: "heading", text: "A heading inside the article"},
      {kind: "figures", wide: true, items: [{src: `${j}/the-last-crossing/ingrid.webp`, caption: "figures, wide: two or three side by side"}, {src: `${j}/the-last-crossing/jonas.webp`, caption: "Each with a caption"}]},
      {kind: "steps", items: [{title: "Story", text: "numbered steps with a bold title"}, {title: "Drafts", text: "and one line each"}]},
      {kind: "quote", label: "A prompt to copy", text: "On @Car deck a grey wave floods knee-deep past the rusted bollard. Medium close-up, 35mm low beside the bollard, handheld."},
      {kind: "status", works: ["What already works, one line each"], open: ["What is still open, one line each"]},
      {kind: "links", items: [{label: "A download", href: "#ds", download: true}, {label: "Another site", href: "#ds", external: true}]},
    ]}/></SitePage>;
}

import {useState, type ReactNode} from "react";
import {Github} from "lucide-react";
import {BrandLogo,CodeLine,EntryLoading,IconLink,SiteImage,SiteLoop,LinkButton,Meta,SegmentedTabs,Toolbar} from "./index";
import {SiteBand,SiteCard,SiteCards,SiteHistory,SiteFooter,SiteHero,SiteNav,SitePage,SitePoints,SitePost,SitePosts,SiteSection,SiteFiles,SiteText} from "./Site";
import {SiteArticle} from "./SiteArticle";
import {SiteEntries,SiteEntry,SiteTopic,SiteTopics} from "./SiteBlog";
import {WelcomeDialogDemo} from "./showcase-dialog-demos";
import {SettingsDemo} from "./showcase-settings";
import {RunHere} from "../team/RunHere";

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
    <Section title="Welcome dialog (first visit, the app on a computer)"><WelcomeDialogDemo/></Section>
    <Section title="Settings dialog (sections, grouped rows, switch)"><SettingsDemo/></Section>
    <Section title="Website with nothing connected (rule 26): RunHere stands where Create would">
      <RunHere/>
      <RunHere connection="pc"/>
    </Section>
    <Section title="Landing page parts (#home, rule 78)"><SiteDemo/></Section>
    <Section title="Journal article (#home/journal, rule 79)"><ArticleDemo/></Section>
  </>;
}

function SiteDemo() {
  const logo = <BrandLogo/>;
  return <SitePage>
    <SiteNav brand={logo} brandHref="#ds" links={[{label: "Product", href: "#ds"}, {label: "Download", href: "#ds", keep: true}]} end={<><IconLink label="GitHub" href="#ds"><Github size={16}/></IconLink><LinkButton variant="primary" href="#ds">Open studio</LinkButton></>}/>
    <SiteHero video="/examples/landing/hero-reel.mp4" poster="/examples/landing/hero-reel.webp" title="SiteHero headline." text="A real film loop inset from the edge, one regular-weight headline over a soft shade." actions={<><LinkButton variant="primary" href="#ds">Primary</LinkButton><LinkButton variant="secondary" href="#ds">Secondary</LinkButton></>} facts="Version 1.0.0 · 400 MB" caption="Where the footage comes from"/>
    <SiteHero low poster="/examples/landing/pier.webp" title="SiteHero low, a still." text="The shorter opening of a page under the home page." actions={<LinkButton variant="accent" href="#ds">Download</LinkButton>} facts="Version 1.0.0, 400 MB"/>
    <SiteSection><SiteHistory title="SiteText and SiteFiles in a fold"><SiteText>A section without a title holds folds that speak for themselves.</SiteText><SiteFiles files={[{label: "A file", note: "400 MB", href: "#ds"}, {label: "Elsewhere", note: "GitHub", href: "#ds", external: true}]}/></SiteHistory></SiteSection>
    <SiteSection title="SiteSection, split" text="The title on the left, one short paragraph on the right. SiteCards alignActions keeps the buttons together even when descriptions wrap.">
      <SiteCards alignActions>
        <SiteCard media={<SiteLoop src="/examples/landing/workbench.mp4" poster="/examples/landing/workbench.webp"/>} title="A card with a loop" text="16:9 media, a title, two lines and one quiet action." action={<LinkButton variant="secondary" href="#ds">Open</LinkButton>}/>
        <SiteCard media={<SiteImage src="/examples/landing/jump.webp"/>} title="A card with a still" text="The picture zooms a little on hover." action={<LinkButton variant="secondary" href="#ds">Open</LinkButton>}/>
        <SiteCard media={<SiteImage src="/examples/landing/kip.webp"/>} title="Three per row" text="One column on a phone." action={<><LinkButton href="#ds">Installer</LinkButton><LinkButton href="#ds">Portable ZIP</LinkButton></>}/>
      </SiteCards>
      <SitePoints numbered label="SitePoints, numbered" items={[{title: "Open the file", text: "Steps in order, one or two sentences each."}, {title: "Let it set itself up", text: "Words only, no picture."}, {title: "Choose what to make", text: "One column on a phone."}]}/>
      <SitePoints items={[{title: "One way", text: "Two points stand in two columns.", action: <LinkButton href="#ds">Choose</LinkButton>}, {title: "Another way", text: "Each can end in one quiet action.", action: <LinkButton href="#ds">Choose</LinkButton>}]}/>
      <SiteHistory title="Previous versions">
        <SiteHistory title="v1.0.0" date="2026-12-01T12:00:00Z">
          <LinkButton href="#ds">Release notes</LinkButton><LinkButton href="#ds">Source ZIP</LinkButton>
        </SiteHistory>
      </SiteHistory>
    </SiteSection>
    <SiteBand image="/examples/landing/dusk.webp" eyebrow="SiteBand" title="A band over a still." text="The case on the left, links on the right." items={[{label: "A link", text: "One line about it.", href: "#ds"}, {label: "Another link", text: "One line about it.", href: "#ds"}]}><CodeLine>git clone https://example.com/repo.git</CodeLine></SiteBand>
    <SiteSection page title="SiteSection page: a page of its own" text="The blog's opening. Its topics follow; each arrangement of SiteEntries shows one kind of article.">
      <SiteTopics current="b"><SegmentedTabs quiet large label="SiteTopics example" value="b" onChange={() => {}} items={[{id: "a", label: "SiteTopics"}, {id: "b", label: "Chosen, always in view"}]}/></SiteTopics>
      <SiteTopic id="ds-lead" title="SiteTopic: lead" text="One heading, one sentence, the way to all of it." action={<LinkButton variant="secondary" href="#ds">Show all</LinkButton>}>
        <SiteEntries layout="lead"><SiteEntry href="#ds" media={<SiteLoop src="/examples/landing/workbench.mp4" poster="/examples/landing/workbench.webp"/>} kicker="Canvas" title="The lead article" text="A wide picture with its words beside it." meta="Film guide · 20 s" date="13 December 2026"/></SiteEntries>
      </SiteTopic>
      {([["cards", "Guides: cards, swiped on a phone"], ["stories", "Film stories: wide pictures"], ["notes", "Release notes: a dated log"], ["list", "Plain results"]] as const).map(([layout, name]) =>
        <SiteTopic key={layout} id={`ds-${layout}`} title={name} text={`SiteEntries layout="${layout}"`}>
          <SiteEntries layout={layout}>{["jump", "kip"].map(picture => <SiteEntry key={picture} href="#ds" media={<SiteImage src={`/examples/landing/${picture}.webp`}/>} kicker="Video" title="An entry with a clear title" text="Two lines at most say what it is about." meta="Guide · 2 min read" date="12 December 2026"/>)}</SiteEntries>
        </SiteTopic>)}
    </SiteSection>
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
  const j = "/examples/journal", film = `${j}/workspace-films/material-swap`;
  return <SitePage><SiteArticle kind="Work in progress" state="Work in progress" date="30 November 2026" title="SiteArticle: one reading column" lead="The header holds the kind, a state for unfinished work, the date, the title and the lead. Blocks follow."
    back={<LinkButton variant="ghost" href="#ds">Blog</LinkButton>}
    blocks={[
      {kind: "text", text: "A paragraph in the reading column, at --site-body in secondary grey."},
      {kind: "figure", wide: true, src: `${film}.webp`, video: `${film}.mp4`, phone: {src: `${film}-phone.webp`, video: `${film}-phone.mp4`}, alt: "An armchair gets a new fabric", caption: "A silent film plays while you see it and has a pause button. A phone gets an upright version."},
      {kind: "steps", items: [{title: "A step can show itself", text: "Three loops in a row, stacked on a phone.", media: {src: `${film}-1.webp`, video: `${film}-1.mp4`}}, {title: "One action each", text: "The loop shows only what the line says.", media: {src: `${film}-2.webp`, video: `${film}-2.mp4`}}, {title: "Then the result", text: "Close enough to judge.", media: {src: `${film}-3.webp`, video: `${film}-3.mp4`}}]},
      {kind: "compare", wide: true, before: `${film}-before.webp`, after: `${film}-after.webp`, beforeLabel: "Before", afterLabel: "After, drag the grip"},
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

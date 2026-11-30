import type {ReactNode} from "react";
import {Github} from "lucide-react";
import {CodeLine,IconLink,LazyVideo,LinkButton,Meta} from "./index";
import {SiteBand,SiteCard,SiteCards,SiteFooter,SiteHero,SiteNav,SitePage,SitePost,SitePosts,SiteSection} from "./Site";
import {WelcomeDialogDemo} from "./showcase-dialog-demos";
import wordmark from "../assets/creativefield-wordmark.png";

/* What a newcomer sees first, for the #ds showcase: the welcome dialog inside the studio and the landing page
   parts (#home). In its own file so Showcase.tsx does not grow past its size. */

type SectionFrame = (props: {title: string; children: ReactNode}) => ReactNode;

export function FirstVisitDemos({Section}: {Section: SectionFrame}) {
  return <>
    <Section title="Welcome dialog (first visit)"><WelcomeDialogDemo/></Section>
    <Section title="Landing page parts (#home, rule 78)"><SiteDemo/></Section>
  </>;
}

function SiteDemo() {
  const logo = <img src={wordmark} alt="CreativeField"/>;
  return <SitePage>
    <SiteNav brand={logo} brandHref="#ds" links={[{label: "Product", href: "#ds"}, {label: "Workflows", href: "#ds"}]} end={<><IconLink label="GitHub" href="#ds"><Github size={16}/></IconLink><LinkButton variant="primary" href="#ds">Open studio</LinkButton></>}/>
    <SiteHero video="/examples/landing/hero-reel.mp4" poster="/examples/landing/hero-reel.webp" title="Build your world." text="SiteHero: a real film loop inset from the edge, one regular-weight headline over a flat scrim." actions={<><LinkButton variant="primary" href="#ds">Primary</LinkButton><LinkButton variant="secondary" href="#ds">Secondary</LinkButton></>} caption="Where the footage comes from"/>
    <SiteSection title="SiteSection, split" text="The title on the left, one short paragraph on the right. SiteCards and SiteCard below.">
      <SiteCards>
        <SiteCard media={<LazyVideo src="/examples/landing/workbench.mp4" poster="/examples/landing/workbench.webp"/>} title="A card with a loop" text="16:9 media, a title, two lines and one quiet action." action={<LinkButton variant="secondary" href="#ds">Open</LinkButton>}/>
        <SiteCard media={<img src="/examples/landing/jump.webp" alt=""/>} title="A card with a still" text="The picture zooms a little on hover." action={<LinkButton variant="secondary" href="#ds">Open</LinkButton>}/>
        <SiteCard media={<img src="/examples/landing/kip.webp" alt=""/>} title="Three per row" text="One column on a phone."/>
      </SiteCards>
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

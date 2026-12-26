import {useEffect,useMemo} from "react";
import {Download,Github} from "lucide-react";
import {CodeLine,IconLink,SiteLoop,LinkButton,Meta,SiteBand,SiteCard,SiteCards,SiteFooter,SiteHero,SiteNav,SitePage,SitePost,SitePosts,SiteSection,type SiteLink} from "../ds";
import {GITHUB_URL,type DownloadStatus} from "../desktop-release";
import {countDownload,heroDownload,thisSystem} from "./download-choice";
import {countEvent} from "./telemetry";
import {DownloadSection,TwoWays} from "./LandingDownloads";
import {useReleaseData} from "./ReleaseHistory";
import {LANDING_HASH,markLandingSeen,studioPlace} from "./route-state";
import {usePlace} from "./landing-place";
import {JournalArticle} from "./JournalArticle";
import {BlogPage,BlogTeaser,BLOG_HASH} from "./Blog";
import {topicById} from "./journal/topics";
import ENTRIES from "virtual:journal-index";
import {homePoster} from "../web-loading";
import {useStudioIntent} from "./studio-intent";
import wordmark from "../assets/creativefield-wordmark.png";

/* The public landing page: what CreativeField is, that it is open source, the workflows we publish and what to
   download. The website's plain address always opens it, and the studio's top bar leads back to it (#home; entry rules: route-state.ts). Every picture and loop
   on it is a real CreativeField render (Heist, made in Film Studio); every link works today (rule 26).
   #home/journal is the blog and #home/journal/<slug> one article, in place of the sections, under the same bar and
   footer. */

const WORKFLOWS = `${GITHUB_URL}/tree/main/native-workflows`;
const workflowFile = (id: string) => `${GITHUB_URL}/blob/main/native-workflows/${id}/template.api.json`;
const section = (id: string) => `${LANDING_HASH}/${id}`;

const NAV: SiteLink[] = [
  {label: "Product", href: section("product")},
  {label: "Blog", href: BLOG_HASH, keep: true},
  {label: "Open source", href: section("open-source")},
  {label: "Workflows", href: section("workflows")},
  {label: "Download", href: section("download"), keep: true},
];

/** Published workflows we lead with: our own graphs, each a ComfyUI API file anyone can import. */
const FEATURED_WORKFLOWS = [
  {id: "hyperflow-h3-flash-i2v", kind: "Video workflow", title: "HyperFlow H3 Flash: picture to video", text: "Bring a picture to life with movement and sound on your own GPU, with an optional upscale finish.", thumb: "/examples/landing/pier.webp"},
  {id: "flux2-klein-relight", kind: "Image workflow", title: "FLUX 3 Klein relight", text: "Relight one picture from a mood or a light you place by hand. The edit graph stays unchanged; the light becomes the instruction.", thumb: "/examples/features/relight.jpg"},
  {id: "qwen-image-21-angles", kind: "Image workflow", title: "Qwen Image 2.1 camera angles", text: "Reshoot a picture from a new azimuth and height with the Multiple-Angles LoRA, one angle per run.", thumb: "/examples/features/angles.jpg"},
  {id: "trellis2-image-to-3d", kind: "3D workflow", title: "TRELLIS.2 picture to 3D", text: "A textured mesh from one picture, with base colour, roughness and normals, saved as GLB.", thumb: "/examples/model3d.webp"},
];

const JOURNAL_PREFIX = `${BLOG_HASH}/`, TOPIC_PREFIX = "topic/";
const TITLE = "CreativeField: build your world";

/** Brings the section a landing address names under the sticky bar; the page's own address goes to its top. */
function showSection(id: string) {
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
  if (id) document.getElementById(id)?.scrollIntoView({behavior, block: "start"});
  else scrollTo({top: 0, behavior});
}

export default function Landing() {
  useStudioIntent();
  const {hash, top, list, setList} = usePlace();
  const slug = hash.startsWith(JOURNAL_PREFIX) ? hash.slice(JOURNAL_PREFIX.length) : "";
  const post = slug ? ENTRIES.find(entry => entry.slug === slug) : undefined;
  /* Any other journal address, such as an old link to a removed post, opens the blog. */
  const blog = !post && (hash === BLOG_HASH || hash.startsWith(JOURNAL_PREFIX));
  const topic = slug.startsWith(TOPIC_PREFIX) ? topicById(slug.slice(TOPIC_PREFIX.length)) : undefined;
  useEffect(() => { markLandingSeen(); countEvent("landing_visit"); const before = document.title; return () => { document.title = before; }; }, []);
  /* After each render for a new hash: the blog and an article open at their top, a section link scrolls under the
     sticky bar, and Back returns to where the reader was (landing-place.ts). */
  useEffect(() => {
    document.title = post ? `${post.title} · CreativeField` : blog ? `${topic ? `${topic.title} · ` : ""}Blog · CreativeField` : TITLE;
    const page = Boolean(post || blog), id = page ? "" : hash.slice(LANDING_HASH.length + 1);
    let frame = 0;
    if (top === undefined) { if (page) scrollTo({top: 0}); else frame = requestAnimationFrame(() => showSection(id)); }
    /* The same link again (Download, after scrolling away) changes no address, so it is followed here. */
    const again = (event: MouseEvent) => {
      const href = (event.target as Element).closest?.("a")?.getAttribute("href");
      if (href === BLOG_HASH && blog) setList({query: "", pages: 1});
      if (href && href === location.hash) showSection(id);
    };
    document.addEventListener("click", again);
    return () => { cancelAnimationFrame(frame); document.removeEventListener("click", again); };
  }, [hash, top, post, blog, topic, setList]);
  const {data: release, failed} = useReleaseData<DownloadStatus>("/api/v1/desktop-release", true);
  const system = useMemo(thisSystem, []), place = useMemo(studioPlace, []);
  const studio = place ?? "#make", studioLabel = place ? "Continue" : "Open the studio";
  const get = heroDownload(system, release, failed);
  const app = get.lead === "app";
  const heroActions = [
    <LinkButton key="app" variant={app ? "accent" : "surface"} href={get.href} onClick={() => { if (app && !get.page) countDownload(system === "mac" ? "mac" : "windows", release?.release?.tag); }} {...(get.page ? {target: "_blank", rel: "noreferrer"} : {})}><Download size={14}/>{get.label}</LinkButton>,
    <LinkButton key="browser" variant={app ? "surface" : "accent"} href={studio}>{place ? "Continue in the browser" : "Try it in the browser"}</LinkButton>,
  ];
  const logo = <img src={wordmark} alt="CreativeField"/>;
  const gitHub = <LinkButton variant="secondary" href={GITHUB_URL} target="_blank" rel="noreferrer"><Github size={14}/>View on GitHub</LinkButton>;
  return <SitePage>
    <SiteNav brand={logo} brandHref={LANDING_HASH} links={NAV} end={<>
      <IconLink label="Source code on GitHub" href={GITHUB_URL}><Github size={16}/></IconLink>
      <LinkButton variant="surface" href={studio}>{studioLabel}</LinkButton>
    </>}/>

    {post ? <JournalArticle entry={post}/> : blog ? <BlogPage topic={topic?.id} list={list} setList={setList}/> : <>
    <SiteHero video="/examples/landing/hero-reel.mp4" poster={homePoster}
      title="Build your world."
      text="A free studio for film, pictures and 3D. Install it on your computer, or try it in the browser first."
      actions={app ? heroActions : heroActions.reverse()} facts={get.facts}
      caption="Heist · made in Film Studio"/>

    <TwoWays open={studio} label={studioLabel}/>

    <SiteSection id="product" title="From one sentence to a finished cut." text="A storyboard, a draft of every shot, finals that keep the draft, then one export with sound. The same pipeline runs every tool in the studio.">
      <SiteCards>
        <SiteCard media={<SiteLoop src="/examples/landing/workbench.mp4" poster="/examples/landing/workbench.webp"/>} title="Film Studio" text="Write the shots, draft each one, render the finals and export the film with its sound, grade and fades." action={<LinkButton variant="secondary" href="#video/storyboard">Start a storyboard</LinkButton>}/>
        <SiteCard media={<SiteLoop src="/examples/landing/jump.mp4" poster="/examples/landing/jump.webp"/>} title="Video and pictures" text="Make a clip from a few words or a photo, then change, extend or upscale it. Pictures, angles and relight sit next door." action={<LinkButton variant="secondary" href="#video/create">Make a video</LinkButton>}/>
        <SiteCard media={<SiteLoop src="/examples/landing/kip.mp4" poster="/examples/landing/kip.webp"/>} title="A cast that stays the same" text="Save a character, a prop or a place once. Every cut keeps the same face, the same jacket and the same light." action={<LinkButton variant="secondary" href="#characters">Save a character</LinkButton>}/>
      </SiteCards>
    </SiteSection>

    <DownloadSection status={release} system={system}/>

    <BlogTeaser/>

    <SiteBand id="open-source" image="/examples/landing/dusk.webp" eyebrow="Open source" title="Yours to run, read and change."
      text="CreativeField is GPL-3.0 and runs on your own computer with ComfyUI and an NVIDIA GPU, or online on your own Comfy credits. No subscription stands between you and your files."
      action={gitHub}
      items={[
        {label: "Source code", text: "The studio, the server and every workflow, in one repository.", href: GITHUB_URL, external: true},
        {label: "Releases", text: "Desktop downloads and release notes.", href: `${GITHUB_URL}/releases`, external: true},
        {label: "Set it up from source", text: "For developers: start the studio from the code on your own machine.", href: `${GITHUB_URL}#readme`, external: true},
      ]}>
      <CodeLine>{`git clone ${GITHUB_URL}.git`}</CodeLine>
    </SiteBand>

    <SiteSection id="workflows" eyebrow="Workflows" title="The graphs behind the studio, ready to import." text="Every workflow CreativeField runs is published as a ComfyUI API graph with its manifest and sources. Open one, download it and drop it onto ComfyUI." action={<LinkButton variant="secondary" href={WORKFLOWS} target="_blank" rel="noreferrer">All workflows</LinkButton>}>
      <SitePosts>
        {FEATURED_WORKFLOWS.map(w => <SitePost key={w.id} thumb={w.thumb} kind={w.kind} title={w.title} text={w.text} action={<LinkButton variant="secondary" href={workflowFile(w.id)} target="_blank" rel="noreferrer">Get the graph</LinkButton>}/>)}
      </SitePosts>
    </SiteSection>

    <SiteSection center title="Make your first film today." text="Open the studio and start with a sentence." action={<LinkButton variant="accent" href={studio}>{studioLabel}</LinkButton>}/>
    </>}

    <SiteFooter brand={logo} line="A free, open-source creative studio on ComfyUI." columns={[
      {title: "Studio", links: [{label: "Download", href: section("download")}, {label: "All tools", href: "#make"}, {label: "Short film", href: "#video/storyboard"}, {label: "Make a video", href: "#video/create"}, {label: "Library", href: "#library"}]},
      {title: "Open source", links: [{label: "GitHub", href: GITHUB_URL, external: true}, {label: "Releases", href: `${GITHUB_URL}/releases`, external: true}, {label: "Workflows", href: WORKFLOWS, external: true}, {label: "License", href: `${GITHUB_URL}/blob/main/LICENSE`, external: true}]},
      {title: "This page", links: NAV}]}
      legal={<Meta parts={["GPL-3.0", "Runs on ComfyUI", "Films and pictures here were made in CreativeField"]}/>}/>
  </SitePage>;
}

import {lazy,Suspense,useEffect,useMemo} from "react";
import {Download,Github} from "lucide-react";
import {BrandLogo,CodeLine,IconLink,SiteImage,SiteLoop,LinkButton,Meta,SiteBand,SiteCard,SiteCards,SiteFooter,SiteHero,SiteHistory,SiteNav,SitePage,SitePoints,SitePost,SitePosts,SiteSection,SiteText,ShimmerText,type SiteLink} from "../ds";
import {GITHUB_URL,type DownloadStatus} from "../desktop-release";
import {countDownload,countReleasesPage,DESKTOP_ONLY,GRAPHICS_NEED,heroDownload,MAC_UNTESTED,thisSystem} from "./download-choice";
import {countEvent} from "./telemetry";
import {useReleaseData} from "./ReleaseHistory";
import {LANDING_HASH,markLandingSeen,studioPlace} from "./route-state";
import {usePlace} from "./landing-place";
import {JournalArticle} from "./JournalArticle";
import {BlogPage,BlogTeaser,BLOG_HASH,topicHref} from "./Blog";
import {topicById} from "./journal/topics";
import ENTRIES from "virtual:journal-index";
import {homePoster} from "../web-loading";
import {useStudioIntent} from "./studio-intent";
import {BuildStamp} from "./BuildStamp";

/* The public landing page: what CreativeField is, that it is open source, the workflows we publish and what to
   download. The website's plain address always opens it, and the studio's top bar leads back to it (#home; entry rules: route-state.ts). Every picture and loop
   on it is a real CreativeField render (Heist, made in Film Studio); every link works today (rule 26).
   #home/journal is the blog and #home/journal/<slug> one article, in place of the sections, under the same bar and
   footer; #home/download is the download page. */

const WORKFLOWS = `${GITHUB_URL}/tree/main/native-workflows`;
const workflowFile = (id: string) => `${GITHUB_URL}/blob/main/native-workflows/${id}/template.api.json`;
const section = (id: string) => `${LANDING_HASH}/${id}`;

const NAV: SiteLink[] = [
  {label: "Product", href: section("product")},
  {label: "Blog", href: BLOG_HASH, keep: true},
  {label: "Open source", href: section("open-source")},
  {label: "Download", href: section("download"), keep: true},
];

/** Published workflows we lead with: our own graphs, each a ComfyUI API file anyone can import. */
const FEATURED_WORKFLOWS = [
  {id: "hyperflow-h3-flash-i2v", kind: "Video workflow", title: "HyperFlow H3 Flash: picture to video", text: "Bring a picture to life with movement and sound on your own GPU, with an optional upscale finish.", thumb: "/examples/landing/pier.webp"},
  {id: "flux2-klein-relight", kind: "Image workflow", title: "FLUX 3 Klein relight", text: "Relight one picture from a mood or a light you place by hand. The edit graph stays unchanged; the light becomes the instruction.", thumb: "/examples/features/relight.jpg"},
  {id: "qwen-image-21-angles", kind: "Image workflow", title: "Qwen Image 2.1 camera angles", text: "Reshoot a picture from a new azimuth and height with the Multiple-Angles LoRA, one angle per run.", thumb: "/examples/features/angles.jpg"},
  {id: "trellis2-image-to-3d", kind: "3D workflow", title: "TRELLIS.2 picture to 3D", text: "A textured mesh from one picture, with base colour, roughness and normals, saved as GLB.", thumb: "/examples/tiles/model3d.webp"},
];

const DownloadPage = lazy(() => import("./LandingDownloads").then(module => ({default: module.DownloadPage})));

/** Browser or computer: the one difference, in two short columns. */
export function TwoWays({open, label}: {/** Where the studio button leads. */ open: string; label: string}) {
  return <SiteSection id="ways" title="On your computer, or in the browser." text="The app has everything. The browser is for a first look, on a phone too.">
    <SitePoints items={[
      {title: "The app on your computer", text: "Has every tool. Your own graphics card does the work, so nothing is charged per picture. It needs a good graphics card and room for large files.",
        action: <LinkButton href="#home/download">See the download</LinkButton>},
      {title: "The browser version", text: "Nothing to install. Edit pictures and plan a film for free. New pictures and videos need your own key from Comfy, a separate online service that charges your account there.",
        action: <LinkButton href={open}>{label}</LinkButton>},
    ]}/>
  </SiteSection>;
}

const JOURNAL_PREFIX = `${BLOG_HASH}/`, TOPIC_PREFIX = "topic/";
const TITLE = "CreativeField, a free studio for pictures, film and 3D";
const DOWNLOAD_HASH = section("download");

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
  const download = hash === DOWNLOAD_HASH;
  const topic = slug.startsWith(TOPIC_PREFIX) ? topicById(slug.slice(TOPIC_PREFIX.length)) : undefined;
  useEffect(() => { markLandingSeen(); countEvent("landing_visit"); const before = document.title; return () => { document.title = before; }; }, []);
  /* After each render for a new hash: the blog and an article open at their top, a section link scrolls under the
     sticky bar, and Back returns to where the reader was (landing-place.ts). */
  useEffect(() => {
    document.title = post ? `${post.title} · CreativeField` : blog ? `${topic ? `${topic.title} · ` : ""}Blog · CreativeField` : download ? "Download CreativeField" : TITLE;
    const page = Boolean(post || blog || download), id = page ? "" : hash.slice(LANDING_HASH.length + 1);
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
  }, [hash, top, post, blog, download, topic, setList]);
  const {data: release, failed} = useReleaseData<DownloadStatus>("/api/v1/desktop-release", true);
  const system = useMemo(thisSystem, []), place = useMemo(studioPlace, []);
  const studio = place ?? "#make", studioLabel = place ? "Continue" : "Open the studio";
  const get = heroDownload(system, release, failed);
  const app = get.lead === "app";
  const browserLabel = place ? "Continue in the browser" : "Look around in the browser";
  const heroActions = [
    <LinkButton key="app" variant={app ? "accent" : "surface"} href={get.href} onClick={() => { if (!app) return; const os = system === "mac" ? "mac" : "windows"; if (get.page) countReleasesPage(os); else countDownload(os, release?.release?.tag); }} {...(get.page ? {target: "_blank", rel: "noreferrer"} : {})}><Download size={14}/>{get.label}</LinkButton>,
    <LinkButton key="browser" variant={app ? "surface" : "accent"} href={studio}>{browserLabel}</LinkButton>,
  ];
  const logo = <BrandLogo/>;
  const links = NAV.map(link => ({...link, current: link.href === (download ? DOWNLOAD_HASH : blog || post ? BLOG_HASH : "")}));
  const facts = app && system === "windows" && release?.release ? `${get.facts} · ${GRAPHICS_NEED}` : get.facts;
  const promise = system === "windows" ? "CreativeField makes it on your own computer."
    : system === "mac" ? MAC_UNTESTED
    : system === "linux" ? `The app runs on Windows and Mac. ${DESKTOP_ONLY}`
    : "Look around here, then get the app on your computer.";
  return <SitePage>
    <SiteNav brand={logo} brandHref={LANDING_HASH} links={links} end={<>
      <IconLink label="Source code on GitHub" href={GITHUB_URL}><Github size={16}/></IconLink>
      <LinkButton variant="surface" href={studio}>{studioLabel}</LinkButton>
    </>}/>

    {post ? <JournalArticle entry={post}/> : blog ? <BlogPage topic={topic?.id} list={list} setList={setList}/>
    : download ? <Suspense fallback={<ShimmerText>Opening the download page…</ShimmerText>}><DownloadPage status={release} failed={failed} system={system} studio={studio} studioLabel={browserLabel}/></Suspense> : <>
    <SiteHero video="/examples/landing/hero-reel.mp4" poster={homePoster}
      title="A free studio for pictures, film and 3D."
      text={`Describe what you want to see, or start with a photo. ${promise}`}
      actions={app ? heroActions : heroActions.reverse()} facts={facts}
      caption="Heist · made in Film Studio"/>

    <SiteSection id="product" title="Start with words, a photo or a clip." text="The same studio takes you from one sentence to a finished film.">
      <SiteCards alignActions>
        <SiteCard media={<SiteImage src="/examples/landing/seagull.webp" reach="0px"/>} title="Pictures" text="Describe a scene, or bring your own photo and change the light, the angle or one part of it." action={<LinkButton variant="secondary" href="#image">Make a picture</LinkButton>}/>
        <SiteCard media={<SiteLoop src="/examples/landing/kip.mp4" poster="/examples/landing/kip.webp"/>} title="Video and film" text="Turn a photo into a clip. Or plan the shots, keep the same cast and join them into one film with sound." action={<>
          <LinkButton variant="secondary" href="#video/create">Make a video</LinkButton>
          <LinkButton variant="secondary" href="#video/storyboard">Start a storyboard</LinkButton>
          <LinkButton variant="secondary" href="#characters">Save a character</LinkButton>
        </>}/>
        <SiteCard media={<SiteImage src="/examples/tiles/model3d.webp" reach="0px"/>} title="3D" text="Give it one clear picture and get a model you can turn and look at from every side." action={<LinkButton variant="secondary" href="#make">See all tools</LinkButton>}/>
      </SiteCards>
    </SiteSection>

    <TwoWays open={studio} label={studioLabel}/>

    <BlogTeaser/>

    <SiteBand id="open-source" image="/examples/landing/dusk.webp" eyebrow="Open source" title="Yours to run, read and change."
      text="CreativeField is free under GPL-3.0. No subscription stands between you and your files."
      action={<>
        <LinkButton variant="surface" href={GITHUB_URL} target="_blank" rel="noreferrer"><Github size={14}/>Source code</LinkButton>
        <LinkButton variant="surface" href={section("workflows")}>Workflows to reuse</LinkButton>
        <LinkButton variant="surface" href={`${GITHUB_URL}/releases`} target="_blank" rel="noreferrer">Releases</LinkButton>
        <LinkButton variant="surface" href={`${GITHUB_URL}#readme`} target="_blank" rel="noreferrer">Set it up from source</LinkButton>
      </>}/>

    <SiteSection id="workflows">
      <SiteHistory title="Workflows to reuse, for people who build with ComfyUI" open={hash === section("workflows") || undefined}>
        <SiteText>Every workflow CreativeField runs is published as a ComfyUI API graph with its manifest and sources. Open one, download it and drop it onto ComfyUI.</SiteText>
        <SitePosts>
          {FEATURED_WORKFLOWS.map(w => <SitePost key={w.id} thumb={w.thumb} kind={w.kind} title={w.title} text={w.text} action={<LinkButton variant="secondary" href={workflowFile(w.id)} target="_blank" rel="noreferrer">Get the graph</LinkButton>}/>)}
        </SitePosts>
        <LinkButton variant="secondary" href={WORKFLOWS} target="_blank" rel="noreferrer">All workflows</LinkButton>
        <CodeLine>{`git clone ${GITHUB_URL}.git`}</CodeLine>
      </SiteHistory>
    </SiteSection>
    </>}

    <SiteFooter brand={logo} line="A free, open source studio for pictures, film and 3D." columns={[
      {title: "Studio", links: [{label: "Download", href: DOWNLOAD_HASH}, {label: "All tools", href: "#make"}, {label: "Make a picture", href: "#image"}, {label: "Make a video", href: "#video/create"}, {label: "Short film", href: "#video/storyboard"}, {label: "Library", href: "#library"}]},
      {title: "Open source", links: [{label: "Source code", href: GITHUB_URL, external: true}, {label: "Releases", href: `${GITHUB_URL}/releases`, external: true}, {label: "Workflows", href: WORKFLOWS, external: true}, {label: "License", href: `${GITHUB_URL}/blob/main/LICENSE`, external: true}]},
      {title: "Read", links: [{label: "Blog", href: BLOG_HASH}, {label: "What is new", href: topicHref("releases")}, {label: "Older versions", href: DOWNLOAD_HASH}]}]}
      legal={<><Meta parts={["GPL-3.0", "Runs on ComfyUI", "Films and pictures here were made in CreativeField"]}/><BuildStamp/></>}/>
  </SitePage>;
}

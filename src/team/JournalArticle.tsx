import {ArrowLeft} from "lucide-react";
import {Button,EmptyState,LinkButton,SearchField,SegmentedTabs,SiteArticle,SiteCard,SiteCards,SiteImage,SiteLoop,SiteSection,Toolbar} from "../ds";
import {lazy, Suspense,useState} from "react";
import {ShimmerText} from "../ds";
import JOURNAL,{areas} from "virtual:journal-index";
import {LANDING_HASH} from "./route-state";

/* The landing page's journal: the list of posts (#home/journal) and one post (#home/journal/<slug>).
   The words and media live in ./journal; the look is SiteArticle and SiteCard from the design system. */

export const journalHref = (slug: string) => `${LANDING_HASH}/journal/${slug}`;

/** The shelves of the list. A guide stands on the shelf of its area, everything without an area is a story. */
const SHELVES: Record<string, string[]> = {
  Canvas: ["Canvas"],
  Image: ["Image", "FotoField", "Characters", "Scenes", "Ad Studio", "Remix Studio"],
  Video: ["Video", "Film Studio", "Storyboard", "Block", "Motion"],
  Sound: ["Audio"],
  "3D": ["3D"],
};
const shelfOf = (slug: string) => {
  const area = areas[slug];
  if (!area) return "Stories";
  return Object.keys(SHELVES).find(shelf => SHELVES[shelf].includes(area)) ?? "Studio";
};
const SHELF_TABS = ["All", ...Object.keys(SHELVES), "Studio", "Stories"].map(id => ({id, label: id}));
const PAGE = 12;

function Posts({posts, feature}: {posts: typeof JOURNAL; /** The first one gets the full row. */ feature?: boolean}) {
  return <SiteCards>
    {posts.map((post, i) => <SiteCard key={post.slug} href={journalHref(post.slug)} feature={feature && i === 0}
      kind={areas[post.slug] ?? post.kind} title={post.title} text={post.lead}
      media={post.loop ? <SiteLoop src={post.loop} poster={post.thumb} onHover={!(feature && i === 0)}/> : <SiteImage src={post.thumb}/>}/>)}
  </SiteCards>;
}

/** The journal section of the landing page. */
export function JournalList() {
  const [query, setQuery] = useState("");
  const [shelf, setShelf] = useState("All");
  const [pages, setPages] = useState(1);
  const search = (value: string) => { setQuery(value); setPages(1); };
  const terms = query.toLowerCase().trim().split(/\s+/);
  const matches = JOURNAL.filter(p => {
    const words = [areas[p.slug], p.title, p.kind, p.lead].join(" ").toLowerCase();
    return (shelf === "All" || shelfOf(p.slug) === shelf) && terms.every(term => words.includes(term));
  });
  const feature = !query.trim(), count = pages * PAGE + Number(feature);
  return <SiteSection id="journal" eyebrow="Journal" title="See it done." text="Short films that show one thing at a time, recorded in the real app, and stories about how our own films were made."
    action={<SearchField label="Search the journal" value={query} onChange={search} placeholder="Search by tool or topic"/>}>
    <Toolbar><SegmentedTabs quiet large label="Show stories about" value={shelf} onChange={id => { setShelf(id); setPages(1); }} items={SHELF_TABS}/></Toolbar>
    {matches.length ? <Posts posts={matches.slice(0, count)} feature={feature}/> : <EmptyState plain title="No matching stories" action={<Button onClick={() => { search(""); setShelf("All"); }}>Clear search</Button>}/>}
    {count < matches.length && <Toolbar><Button onClick={() => setPages(n => n + 1)}>Show more stories</Button></Toolbar>}
  </SiteSection>;
}

/** One post, then the others. */
const ArticleBody = lazy(async () => {
  const {journalPost} = await import("./journal");
  return {default: function Body({slug}: {slug: string}) {
    const post = journalPost(slug);
    if(!post)return null;
    const linked=new Set(post.blocks.flatMap(block=>block.kind==="links"?block.items.map(item=>item.href):[]));
    const related=(id:string)=>Number(Boolean(areas[slug])&&areas[slug]===areas[id]);
    const others=JOURNAL.filter(other=>other.slug!==slug&&!linked.has(journalHref(other.slug)))
      .sort((a,b)=>related(b.slug)-related(a.slug));
    return <>
      <SiteArticle kind={post.area??post.kind} date={post.date} title={post.title} lead={post.lead} state={post.state} blocks={post.blocks}
        back={<LinkButton variant="ghost" href={`${LANDING_HASH}/journal`}><ArrowLeft size={14}/>Journal</LinkButton>}/>
      <SiteSection title="More from the journal">
        <Posts posts={others.slice(0,3)}/>
      </SiteSection>
    </>;
  }};
});

export function JournalArticle({post}: {post: (typeof JOURNAL)[number]}) {
  return <>
    <Suspense fallback={<ShimmerText>Opening article…</ShimmerText>}>
      <ArticleBody slug={post.slug}/>
    </Suspense>
  </>;
}

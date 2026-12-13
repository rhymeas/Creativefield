import {ArrowLeft} from "lucide-react";
import {Button,EmptyState,LinkButton,SearchField,SiteArticle,SitePost,SitePosts,SiteSection,Toolbar} from "../ds";
import {lazy, Suspense,useState} from "react";
import {ShimmerText} from "../ds";
import JOURNAL,{areas} from "virtual:journal-index";
import {LANDING_HASH} from "./route-state";

/* The landing page's journal: the list of posts (#home/journal) and one post (#home/journal/<slug>).
   The words and media live in ./journal; the look is SiteArticle and SitePost from the design system. */

export const journalHref = (slug: string) => `${LANDING_HASH}/journal/${slug}`;

function Posts({posts}: {posts: typeof JOURNAL}) {
  return <SitePosts>
    {posts.map(post => <SitePost key={post.slug} thumb={post.thumb} kind={post.kind} title={post.title} text={post.lead} action={<LinkButton variant="secondary" href={journalHref(post.slug)}>Read</LinkButton>}/>)}
  </SitePosts>;
}

/** The journal section of the landing page. */
export function JournalList() {
  const [query,setQuery]=useState("");
  const [count,setCount]=useState(15);
  const search=(value:string)=>{setQuery(value);setCount(15)};
  const terms=query.toLowerCase().trim().split(/\s+/);
  const matches=JOURNAL.filter(p=>{
    const words=[areas[p.slug],p.title,p.kind,p.lead].join(" ").toLowerCase();
    return terms.every(term=>words.includes(term));
  });
  return <SiteSection id="journal" eyebrow="Journal" title="Inside CreativeField." text="Watch a 20-second guide or explore how a film was made."
    action={<SearchField label="Search the journal" value={query} onChange={search} placeholder="Search by workspace or topic"/>}>
    {matches.length?<Posts posts={matches.slice(0,count)}/>:<EmptyState plain title="No matching stories" action={<Button onClick={()=>search("")}>Clear search</Button>}/>}
    {count<matches.length&&<Toolbar><Button onClick={()=>setCount(n=>n+15)}>Show more stories</Button></Toolbar>}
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
      <SiteArticle kind={post.kind} date={post.date} title={post.title} lead={post.lead} state={post.state} blocks={post.blocks}
        back={<LinkButton variant="ghost" href={`${LANDING_HASH}/journal`}><ArrowLeft size={14}/>Journal</LinkButton>}/>
      <SiteSection title="More from the journal">
        <Posts posts={others.slice(0,4)}/>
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

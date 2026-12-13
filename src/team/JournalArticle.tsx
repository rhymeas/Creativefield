import {ArrowLeft} from "lucide-react";
import {LinkButton,SiteArticle,SitePost,SitePosts,SiteSection} from "../ds";
import {lazy, Suspense} from "react";
import {ShimmerText} from "../ds";
import JOURNAL from "virtual:journal-index";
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
  return <SiteSection id="journal" eyebrow="Journal" title="Inside CreativeField." text="Watch a 20-second field note, follow a studio guide or explore how a film was made.">
    <Posts posts={JOURNAL}/>
  </SiteSection>;
}

/** One post, then the others. */
const ArticleBody = lazy(async () => {
  const {journalPost} = await import("./journal");
  return {default: function Body({slug}: {slug: string}) {
    const post = journalPost(slug);
    if(!post)return null;
    const linked=new Set(post.blocks.flatMap(block=>block.kind==="links"?block.items.map(item=>item.href):[]));
    const others=JOURNAL.filter(other=>other.slug!==slug&&!linked.has(journalHref(other.slug)));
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

import {ArrowLeft} from "lucide-react";
import {LinkButton,SiteArticle,SitePost,SitePosts,SiteSection} from "../ds";
import {JOURNAL,type JournalPost} from "./journal";
import {LANDING_HASH} from "./route-state";

/* The landing page's journal: the list of posts (#home/journal) and one post (#home/journal/<slug>).
   The words and media live in ./journal; the look is SiteArticle and SitePost from the design system. */

export const journalHref = (slug: string) => `${LANDING_HASH}/journal/${slug}`;

function Posts({posts}: {posts: JournalPost[]}) {
  return <SitePosts>
    {posts.map(post => <SitePost key={post.slug} thumb={post.thumb} kind={post.kind} title={post.title} text={post.lead} action={<LinkButton variant="secondary" href={journalHref(post.slug)}>Read</LinkButton>}/>)}
  </SitePosts>;
}

/** The journal section of the landing page. */
export function JournalList() {
  return <SiteSection id="journal" eyebrow="Journal" title="Notes from making films with it." text="How our films were made, guides to the studio, and the film we are still working on.">
    <Posts posts={JOURNAL}/>
  </SiteSection>;
}

/** One post, then the others. */
export function JournalArticle({post}: {post: JournalPost}) {
  return <>
    <SiteArticle kind={post.kind} date={post.date} title={post.title} lead={post.lead} state={post.state} blocks={post.blocks}
      back={<LinkButton variant="ghost" href={`${LANDING_HASH}/journal`}><ArrowLeft size={14}/>Journal</LinkButton>}/>
    <SiteSection title="More from the journal">
      <Posts posts={JOURNAL.filter(other => other.slug !== post.slug).slice(0, 4)}/>
    </SiteSection>
  </>;
}

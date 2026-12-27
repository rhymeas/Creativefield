import {ArrowLeft} from "lucide-react";
import {LinkButton,ShimmerText,SiteSection} from "../ds";
import {lazy, Suspense} from "react";
import ENTRIES from "virtual:journal-index";
import {splitTitle,topicById,type BlogEntry} from "./journal/topics";
import {BLOG_HASH,Entries,journalHref} from "./Blog";

/* One article of the blog (#home/journal/<slug>), then three more. The words and media live in ./journal;
   the look is SiteArticle from the design system (rule 79). */

const ArticleBody = lazy(async () => {
  /* The article's parts and words load when an article is opened, not with the home page. */
  const [{journalPost}, {SiteArticle}] = await Promise.all([import("./journal"), import("../ds/SiteArticle")]);
  return {default: function Body({entry}: {entry: BlogEntry}) {
    const post = journalPost(entry.slug);
    if(!post)return null;
    const linked=new Set(post.blocks.flatMap(block=>block.kind==="links"?block.items.map(item=>item.href):[]));
    const related=(other:BlogEntry)=>Number(other.topic===entry.topic);
    const others=ENTRIES.filter(other=>other.slug!==entry.slug&&!linked.has(journalHref(other.slug)))
      .sort((a,b)=>related(b)-related(a));
    return <>
      <SiteArticle kind={[...new Set([topicById(entry.topic)!.title,entry.label])].join(" · ")} date={`${post.date} · ${entry.time}`} title={splitTitle(post.title).title} lead={post.lead} state={post.state} blocks={post.blocks}
        back={<LinkButton variant="ghost" href={BLOG_HASH}><ArrowLeft size={14}/>Blog</LinkButton>}/>
      <SiteSection title="Read next.">
        <Entries entries={others.slice(0,3)} layout="stories"/>
      </SiteSection>
    </>;
  }};
});

export function JournalArticle({entry}: {entry: BlogEntry}) {
  return <Suspense fallback={<ShimmerText>Opening article…</ShimmerText>}>
    <ArticleBody entry={entry}/>
  </Suspense>;
}

import {Button,EmptyState,LinkButton,SearchField,SegmentedTabs,SiteEntries,SiteEntry,SiteImage,SiteLoop,SiteSection,SiteTopic,SiteTopics,Toolbar,type SiteEntryLayout} from "../ds";
import ENTRIES from "virtual:journal-index";
import {newestFirst,TOPICS,topicById,type BlogEntry,type TopicId} from "./journal/topics";
import type {BlogList} from "./landing-place";
import {LANDING_HASH} from "./route-state";

/* The blog (#home/journal): the lead article, then the newest of every topic; one topic alone at
   #home/journal/topic/<id>; a search gives one plain list. The words and media of the articles live in
   ./journal; the look is SiteEntries in the design system (rule 78). */

export const BLOG_HASH = `${LANDING_HASH}/journal`;
export const journalHref = (slug: string) => `${BLOG_HASH}/${slug}`;
export const topicHref = (id: TopicId) => `${BLOG_HASH}/topic/${id}`;

const NEWEST = newestFirst(ENTRIES);
const PAGE = 12;
const SHAPE: Partial<Record<TopicId, SiteEntryLayout>> = {films: "stories", releases: "notes"};
const TABS = [{id: "all", label: "All"}, ...TOPICS.map(topic => ({id: topic.id as string, label: topic.tab}))];

/** The topic or tool an entry is about; `mixed` lists, which gather several topics, name both. */
const kickerOf = (entry: BlogEntry, mixed?: boolean) => {
  const topic = topicById(entry.topic)!.tab;
  return mixed && entry.tool ? `${topic} · ${entry.tool}` : mixed ? topic : entry.tool ?? topic;
};

export function Entries({entries, layout, moving, mixed}: {entries: BlogEntry[]; layout: SiteEntryLayout; /** The first loop plays by itself. */ moving?: boolean; mixed?: boolean}) {
  /* Under its own heading a topic's name alone would only repeat; beside named tools it keeps the row even. */
  const named = mixed || entries.some(entry => entry.tool);
  return <SiteEntries layout={layout}>
    {entries.map((entry, i) => <SiteEntry key={entry.slug} href={journalHref(entry.slug)}
      kicker={named ? kickerOf(entry, mixed) : undefined}
      title={entry.title} text={entry.lead} meta={`${entry.label} · ${entry.time}`} date={entry.date}
      media={entry.loop ? <SiteLoop src={entry.loop} poster={entry.cover} onHover={!(moving && i === 0)}/> : <SiteImage src={entry.cover}/>}/>)}
  </SiteEntries>;
}

/** The whole blog, or one topic of it. */
export function BlogPage({topic, list, setList}: {topic?: TopicId; list: BlogList; setList: (list: BlogList) => void}) {
  const {query, pages} = list;
  const search = (query: string) => setList({query, pages: 1});
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const chosen = topic ? topicById(topic)! : undefined;
  const matches = NEWEST.filter(entry => {
    const words = [topicById(entry.topic)!.title, entry.tool, entry.title, entry.label, entry.lead].join(" ").toLowerCase();
    return (!topic || entry.topic === topic) && terms.every(term => words.includes(term));
  });
  const lead = NEWEST[0];
  return <SiteSection page title={chosen ? chosen.title : "Guides and stories from the studio."}
    text={chosen ? chosen.text : "Short guides, how our own films were made, and what is new in CreativeField."}
    action={<SearchField label="Search the blog" value={query} onChange={search} placeholder="Search articles"/>}>
    <SiteTopics current={topic ?? "all"}><SegmentedTabs quiet large label="Topics" value={topic ?? "all"} items={TABS}
      onChange={id => { location.hash = id === "all" ? BLOG_HASH : topicHref(id as TopicId); }}/></SiteTopics>
    {!chosen && !terms.length ? <>
      <SiteTopic id="latest" title="Latest">
        <Entries entries={[lead]} layout="lead" moving mixed/>
      </SiteTopic>
      {TOPICS.map(({id, title, text}) => {
        const all = NEWEST.filter(entry => entry.topic === id), layout = SHAPE[id] ?? "cards";
        const shown = all.filter(entry => entry !== lead).slice(0, layout === "stories" ? 3 : 4);
        return shown.length > 0 && <SiteTopic key={id} id={id} title={title} text={text}
          action={<LinkButton variant="secondary" href={topicHref(id)} aria-label={`Show all ${title}`}>Show all {all.length}</LinkButton>}>
          <Entries entries={shown} layout={layout}/>
        </SiteTopic>;
      })}
    </> : matches.length ? <>
      <Entries entries={matches.slice(0, pages * PAGE)} layout={topic === "releases" && !terms.length ? "notes" : "list"} mixed={!chosen}/>
      {pages * PAGE < matches.length && <Toolbar><Button onClick={() => setList({query, pages: pages + 1})}>Show more articles</Button></Toolbar>}
    </> : <EmptyState plain title="No matching articles" action={<Button onClick={() => { search(""); location.hash = BLOG_HASH; }}>Clear search</Button>}/>}
  </SiteSection>;
}

/** The landing page's short look at the blog: the newest article, film story and release notes. */
export function BlogTeaser() {
  const shown = [...new Set([NEWEST[0], ...(["story", "note"] as const).map(format => NEWEST.find(entry => entry.format === format && entry !== NEWEST[0]))])]
    .filter((entry): entry is BlogEntry => Boolean(entry));
  return <SiteSection id="blog" title="From the blog." text="Guides to the studio, how our films were made, and what is new."
    action={<LinkButton variant="secondary" href={BLOG_HASH}>All articles</LinkButton>}>
    <Entries entries={shown} layout="stories" mixed/>
  </SiteSection>;
}

import {useEffect,useRef,type ReactNode} from "react";
import {Toolbar} from "./components";
import "./site.css";
import "./site-blog.css";

/* The blog's parts on the public site (README rule 78). One entry, five arrangements: the lead article, guides
   as cards, film stories as wide pictures, release notes as dated rows and a plain result list. The screen
   chooses the arrangement by the kind of article; looks live here only. */

/** The row of topics. On a phone it is one row to swipe, and the chosen topic is always in view. */
export function SiteTopics({current, children}: {current: string; children: ReactNode}) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tab = row.current?.querySelector<HTMLElement>('[aria-selected="true"]'), bar = tab?.parentElement;
    if (!tab || !bar) return;
    const at = tab.getBoundingClientRect(), frame = bar.getBoundingClientRect();
    bar.scrollLeft += at.left - frame.left - (frame.width - at.width) / 2;
  }, [current]);
  return <div ref={row}><Toolbar>{children}</Toolbar></div>;
}

/** One topic of the blog: its heading, one sentence, the way to all of it, then its newest entries. */
export function SiteTopic({id, title, text, action, children}: {id: string; title: string; text?: string; action?: ReactNode; children: ReactNode}) {
  return <section className="ds-sitetopic" aria-labelledby={`topic-${id}`} data-topic={id}>
    <header className="ds-sitetopic__head">
      <div className="ds-sitetopic__titles">
        <h2 id={`topic-${id}`} className="ds-sitetopic__title">{title}</h2>
        {text && <p className="ds-sitetopic__text">{text}</p>}
      </div>
      {action && <div className="ds-site__actions">{action}</div>}
    </header>
    {children}
  </section>;
}

export type SiteEntryLayout = "lead" | "cards" | "stories" | "notes" | "list";

/** The arrangement of entries. On a phone `cards` become one row to swipe, so a topic stays one screen tall. */
export function SiteEntries({layout, children}: {layout: SiteEntryLayout; children: ReactNode}) {
  return <div className="ds-entries" data-layout={layout}>{children}</div>;
}

/** One article in a list: the whole entry is the link. `meta` says what to expect, `date` when it was written. */
export function SiteEntry({href, media, kicker, title, text, meta, date}: {href: string; media: ReactNode; /** The topic or tool it is about. */ kicker?: string; title: string; text: string; meta: string; date: string}) {
  return <article className="ds-entry">
    <a className="ds-entry__link" href={href}>
      <div className="ds-entry__media">{media}</div>
      <div className="ds-entry__words">
        {kicker && <span className="ds-site__eyebrow">{kicker}</span>}
        <h3 className="ds-entry__title">{title}</h3>
        <p className="ds-entry__text">{text}</p>
        <span className="ds-entry__meta">{meta}</span>
      </div>
      <time className="ds-entry__date">{date}</time>
    </a>
  </article>;
}

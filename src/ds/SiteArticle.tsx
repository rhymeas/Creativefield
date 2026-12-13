import type {ReactNode} from "react";
import {Download,ExternalLink} from "lucide-react";
import {LazyVideo,LinkButton,Meta,Tag,useCopy} from "./components";
import "./site-article.css";

/* A journal article on the landing page (README rule 79): one reading column with a header, and typed blocks that
   the screen fills with words and media. Media may break out of the column (`wide`). Looks live here only. */

export type ArticleMedia = {src: string; /** A loop (muted, plays while visible) or, with `film`, a film with sound and controls. */ video?: string; film?: boolean; alt?: string; caption?: string};

export type ArticleBlock =
  | {kind: "text"; text: string}
  | {kind: "heading"; text: string}
  | ({kind: "figure"; wide?: boolean} & ArticleMedia)
  | {kind: "figures"; items: ArticleMedia[]; wide?: boolean}
  | {kind: "list"; items: string[]}
  | {kind: "steps"; items: Array<{title: string; text: string}>}
  | {kind: "facts"; items: Array<{value: string; label: string}>}
  /** Text to copy as it is: a prompt, a script page. */
  | {kind: "quote"; label: string; text: string}
  /** Where a piece of work in progress stands: what works, what is still open. */
  | {kind: "status"; works: string[]; open: string[]}
  | {kind: "links"; items: Array<{label: string; href: string; external?: boolean; download?: boolean}>};

function Media({media}: {media: ArticleMedia}) {
  return <figure className="ds-article__figure">
    <div className="ds-article__media" data-no-hover-preview={media.film||undefined}>
      {media.video ? <LazyVideo src={media.video} poster={media.src} controls={media.film} label={media.film ? media.alt : undefined}/> : <img src={media.src} alt={media.alt ?? ""} loading="lazy"/>}
    </div>
    {media.caption && <figcaption className="ds-article__caption">{media.caption}</figcaption>}
  </figure>;
}

function Quote({label, text}: {label: string; text: string}) {
  const [copied, copy] = useCopy();
  return <div className="ds-article__quote">
    <div className="ds-article__quote-head">
      <span className="ds-site__eyebrow">{label}</span>
      <button type="button" className="ds-article__copy" onClick={event => copy(text, event.currentTarget.closest("div"))}>{copied === "done" ? "Copied" : copied === "failed" ? "Select and copy" : "Copy"}</button>
    </div>
    <pre className="ds-article__pre">{text}</pre>
  </div>;
}

function Block({block}: {block: ArticleBlock}) {
  switch (block.kind) {
    case "text": return <p className="ds-article__text">{block.text}</p>;
    case "heading": return <h2 className="ds-article__heading">{block.text}</h2>;
    case "figure": return <div className="ds-article__row" data-wide={block.wide || undefined}><Media media={block}/></div>;
    case "figures": return <div className="ds-article__row ds-article__figures" data-wide={block.wide || undefined} data-count={block.items.length === 4 ? 2 : Math.min(block.items.length, 3)}>{block.items.map(m => <Media key={m.src} media={m}/>)}</div>;
    case "list": return <ul className="ds-article__list">{block.items.map(i => <li key={i}>{i}</li>)}</ul>;
    case "steps": return <ol className="ds-article__steps">{block.items.map(s => <li key={s.title}><strong>{s.title}</strong><span>{s.text}</span></li>)}</ol>;
    case "facts": return <ul className="ds-article__facts">{block.items.map(f => <li key={f.label}><strong>{f.value}</strong><span>{f.label}</span></li>)}</ul>;
    case "quote": return <Quote label={block.label} text={block.text}/>;
    case "status": return <div className="ds-article__status">
      <section><span className="ds-site__eyebrow">What works</span><ul className="ds-article__list">{block.works.map(i => <li key={i}>{i}</li>)}</ul></section>
      <section><span className="ds-site__eyebrow">Still open</span><ul className="ds-article__list">{block.open.map(i => <li key={i}>{i}</li>)}</ul></section>
    </div>;
    case "links": return <div className="ds-site__actions ds-article__links">{block.items.map(l => <LinkButton key={l.href} variant="secondary" href={l.href} {...(l.external ? {target: "_blank", rel: "noreferrer"} : {})} {...(l.download ? {download: true} : {})}>{l.download ? <Download size={14}/> : l.external ? <ExternalLink size={14}/> : null}{l.label}</LinkButton>)}</div>;
  }
}

/** The article: back link, kind (or its state, such as Work in progress, as a tag) and date, title, lead, then the blocks. */
export function SiteArticle({kind, date, title, lead, state, back, blocks}: {kind: string; date: string; title: string; lead: string; state?: string; back?: ReactNode; blocks: ArticleBlock[]}) {
  return <article className="ds-article">
    <header className="ds-article__head">
      {back}
      <div className="ds-article__kicker">{state ? <Tag>{state}</Tag> : <span className="ds-site__eyebrow">{kind}</span>}<Meta>{date}</Meta></div>
      <h1 className="ds-article__title">{title}</h1>
      <p className="ds-article__lead">{lead}</p>
    </header>
    {blocks.map((block, i) => <Block key={i} block={block}/>)}
  </article>;
}

import {useState,type ReactNode} from "react";
import {Download,ExternalLink,Pause,Play} from "lucide-react";
import {IconButton,LazyVideo,LinkButton,Meta,Tag,useCopy,useReducedMotion} from "./components";
import {CompareWipe} from "./PrecisionCompare";
import {usePhone} from "./gestures";
import "./site-article.css";

/* A journal article on the landing page (README rule 79): one reading column with a header, and typed blocks that
   the screen fills with words and media. Media may break out of the column (`wide`). Looks live here only. */

export type ArticleMedia = {src: string; /** A loop (muted, plays while visible) or, with `film`, a film with sound and controls. */ video?: string; film?: boolean; alt?: string; caption?: string; /** The upright version a phone gets instead. */ phone?: {src: string; video: string}};

export type ArticleBlock =
  | {kind: "text"; text: string}
  | {kind: "heading"; text: string}
  | ({kind: "figure"; wide?: boolean} & ArticleMedia)
  | {kind: "figures"; items: ArticleMedia[]; wide?: boolean}
  | {kind: "list"; items: string[]}
  /** Numbered steps. With media each step shows its own loop: three in a row, stacked on a phone. */
  | {kind: "steps"; items: Array<{title: string; text: string; media?: ArticleMedia}>}
  /** Before and after of one picture under a divider to drag. */
  | {kind: "compare"; before: string; after: string; beforeLabel: string; afterLabel: string; wide?: boolean}
  | {kind: "facts"; items: Array<{value: string; label: string}>}
  /** Text to copy as it is: a prompt, a script page. */
  | {kind: "quote"; label: string; text: string}
  /** Where a piece of work in progress stands: what works, what is still open. */
  | {kind: "status"; works: string[]; open: string[]}
  | {kind: "links"; items: Array<{label: string; href: string; external?: boolean; download?: boolean}>};

/** A silent loop with its own pause button; under reduced motion it waits for Play. */
function Loop({src, poster, label}: {src: string; poster: string; label?: string}) {
  const reduced = useReducedMotion();
  const [chosen, setChosen] = useState<boolean>();
  const playing = chosen ?? !reduced;
  return <>
    <LazyVideo src={src} poster={poster} label={label} playing={playing}/>
    <IconButton className="ds-article__pause" label={playing ? "Pause" : "Play"} onClick={() => setChosen(!playing)}>{playing ? <Pause size={14}/> : <Play size={14}/>}</IconButton>
  </>;
}

function Media({media}: {media: ArticleMedia}) {
  const phone = usePhone();
  const {src, video} = phone && media.phone ? media.phone : media;
  return <figure className="ds-article__figure">
    <div className="ds-article__media" data-no-hover-preview={media.video ? "" : undefined}>
      {!video ? <img src={src} alt={media.alt ?? ""} loading="lazy"/>
        : media.film ? <LazyVideo src={video} poster={src} controls label={media.alt}/> : <Loop key={video} src={video} poster={src} label={media.alt}/>}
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
    case "steps": return block.items.some(s => s.media) ? <ol className="ds-article__steps ds-article__walk" data-wide>{block.items.map(s => <li key={s.title}>{s.media && <Media media={s.media}/>}<strong>{s.title}</strong><span>{s.text}</span></li>)}</ol> : <ol className="ds-article__steps">{block.items.map(s => <li key={s.title}><strong>{s.title}</strong><span>{s.text}</span></li>)}</ol>;
    case "facts": return <ul className="ds-article__facts">{block.items.map(f => <li key={f.label}><strong>{f.value}</strong><span>{f.label}</span></li>)}</ul>;
    case "compare": return <div className="ds-article__row" data-wide={block.wide || undefined}><CompareWipe plain before={block.before} after={block.after} beforeLabel={block.beforeLabel} afterLabel={block.afterLabel}/></div>;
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

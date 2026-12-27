import {useCallback, useEffect, useRef, useState, type ReactNode, type Ref} from "react";
import {ArrowUpRight, Download} from "lucide-react";
import {Collapsible, LazyVideo, useStillPreviews} from "./components";
import {useNearScreen} from "./use-near-screen";
import "./site.css";
import "./site-phone.css";

/* The public landing page parts (README rule 78). A reading page, not a studio: one inset hero with a real
   film loop, sections with a title on the left and a short paragraph on the right, three-up cards, one band
   over a still, a list of posts and a quiet footer. Words come from the screen; looks live here only. */

export type SiteLink = {label: string; href: string; /** Opens another site in a new tab and shows a small arrow. */ external?: boolean; /** Stays in the page's top bar on a phone, where the other links leave it. */ keep?: boolean; /** The page being read. */ current?: boolean};

const linkProps = (l: SiteLink) => l.external ? {href: l.href, target: "_blank", rel: "noreferrer"} : {href: l.href};

/** The landing's own top bar: the logo, a few section links and the actions at the end. Sticky, glass over the page. */
export function SiteNav({brand, brandHref, links, end}: {brand: ReactNode; brandHref: string; links: SiteLink[]; end?: ReactNode}) {
  return <header className="ds-sitenav">
    <a className="ds-sitenav__brand" href={brandHref} aria-label="CreativeField home">{brand}</a>
    <nav className="ds-sitenav__links" aria-label="Page">{links.map(l => <a key={l.href} className="ds-sitenav__link" data-keep={l.keep || undefined} aria-current={l.current ? "page" : undefined} {...linkProps(l)}>{l.label}</a>)}</nav>
    <div className="ds-sitenav__end">{end}</div>
  </header>;
}

/** Keep the image box even when it is far offscreen. Native lazy images alone can
 * start downloading several viewports ahead while the page's CSS is arriving. */
export function SiteImage({src, className, reach = "240px"}: {src:string; className?:string; /** How far below the window it starts to load; "0px" for a picture just under the opening. */ reach?:string}) {
  const image = useRef<HTMLImageElement>(null);
  const near = useNearScreen(image, reach);
  return <img ref={image} src={near ? src : undefined} alt="" className={className} decoding="async"/>;
}

/** A decorative loop has a real still underneath it. Wait until the poster has painted
 * and the user has stopped passing through this section before requesting video. */
export function SiteLoop({src, poster, hero = false, onHover = false}: {src:string; poster:string; hero?:boolean; /** Inside a SiteCard link: a mouse plays it by pointing at the card, a finger by scrolling it into view. */ onHover?:boolean}) {
  const picture = useRef<HTMLImageElement>(null);
  const near = useNearScreen(picture, "120px");
  const reduced = useStillPreviews();
  const [ready, setReady] = useState(false);
  const [visible, setVisible] = useState(false);
  const [pointed, setPointed] = useState(false);
  useEffect(() => {
    const card = onHover && window.matchMedia?.("(hover: hover)").matches ? picture.current?.closest("a") : null;
    if (!card) { setPointed(true); return; }
    const on = () => setPointed(true), off = () => setPointed(false);
    off();
    card.addEventListener("pointerenter", on); card.addEventListener("pointerleave", off);
    card.addEventListener("focus", on); card.addEventListener("blur", off);
    return () => {
      card.removeEventListener("pointerenter", on); card.removeEventListener("pointerleave", off);
      card.removeEventListener("focus", on); card.removeEventListener("blur", off);
    };
  }, [onHover]);
  useEffect(() => {
    const image = picture.current;
    if (!image || reduced || !ready || typeof IntersectionObserver === "undefined") return;
    let timer: number | undefined;
    let inView = false;
    const sync = () => {
      window.clearTimeout(timer);
      if (!inView || document.hidden) setVisible(false);
      else timer = window.setTimeout(() => setVisible(true), 180);
    };
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting && entry.intersectionRatio >= 0.1;
      sync();
    }, {threshold:0.1});
    observer.observe(image);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [ready, reduced, src]);
  return <>
    <img ref={picture} src={hero || near ? poster : undefined} alt="" fetchPriority={hero ? "high" : "auto"}
      onLoad={() => setReady(true)} onError={() => setReady(true)}/>
    {visible && pointed && !reduced && <LazyVideo src={src} poster={poster}/>}
  </>;
}

/** The opening: a film loop or a still inset from the window edge, one regular-weight headline at the bottom left over a
 *  soft shade. `low` is the shorter opening of a page under the home page. */
export function SiteHero({video, poster, title, text, actions, facts, caption, low}: {video?: string; poster: string; title: string; text?: string; actions?: ReactNode; /** One line under the buttons: a version and size, or why there is none. */ facts?: ReactNode; /** Where the footage comes from, quiet at the bottom right. */ caption?: ReactNode; low?: boolean}) {
  return <section className="ds-sitehero" data-low={low || undefined}>
    <div className="ds-sitehero__media" aria-hidden>
      {video ? <SiteLoop src={video} poster={poster} hero/> : <img src={poster} alt="" fetchPriority="high"/>}
    </div>
    <div className="ds-sitehero__words">
      <h1 className="ds-sitehero__title">{title}</h1>
      {text && <p className="ds-sitehero__text" aria-live="polite">{text}</p>}
      {actions && <div className="ds-site__actions">{actions}</div>}
      {facts && <p className="ds-sitehero__facts" aria-live="polite">{facts}</p>}
    </div>
    {caption && <span className="ds-sitehero__caption">{caption}</span>}
  </section>;
}

/** A quiet paragraph inside a section or a fold. */
export function SiteText({children}: {children: ReactNode}) {
  return <p className="ds-sitepoint__text">{children}</p>;
}

export type SiteFile = {label: string; href: string; /** A size or a file type, quiet at the end of the row. */ note?: string; external?: boolean; download?: boolean; onClick?: () => void};

/** Every file there is, one full-width row each: the name, its size, the way to get it. */
export function SiteFiles({files}: {files: SiteFile[]}) {
  return <ul className="ds-sitefiles">{files.map(file => <li key={file.label}>
    <a className="ds-sitefiles__row" href={file.href} onClick={file.onClick} download={file.download} {...(file.external ? {target: "_blank", rel: "noreferrer"} : {})}>
      <span className="ds-sitefiles__label">{file.label}</span>
      {file.note && <span className="ds-sitefiles__note">{file.note}</span>}
      {file.external ? <ArrowUpRight size={14} aria-hidden/> : <Download size={14} aria-hidden/>}
    </a>
  </li>)}</ul>;
}

function assignRef<T>(ref: Ref<T> | undefined, node: T | null) {
  if (typeof ref === "function") ref(node);
  else if (ref && "current" in ref) (ref as React.MutableRefObject<T | null>).current = node;
}

/** Gently reveals a section on scroll without hiding anything before JS runs or when reduced motion is preferred. */
function useSiteReveal<T extends HTMLElement>(externalRef?: Ref<T>) {
  const localRef = useRef<T | null>(null);
  const setRef = useCallback((node: T | null) => {
    localRef.current = node;
    assignRef(externalRef, node);
  }, [externalRef]);
  useEffect(() => {
    const el = localRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (el.getBoundingClientRect().top < window.innerHeight * 0.96) {
      el.dataset.revealed = "true";
      return;
    }
    el.dataset.reveal = "armed";
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      el.dataset.revealed = "true";
      observer.disconnect();
    }, {threshold: 0.01, rootMargin: "0px"});
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (el.dataset.revealed !== "true") delete el.dataset.reveal;
    };
  }, []);
  return setRef;
}

/** One section of the page. `split`: the title on the left, the paragraph on the right; `center`: one centred statement. */
export function SiteSection({id, sectionRef, eyebrow, title, text, center, page, action, children}: {id?: string; sectionRef?: React.Ref<HTMLElement>; eyebrow?: string; /** Left out, the section has no head: folds that speak for themselves. */ title?: string; text?: string; center?: boolean; /** The opening of a page of its own, with the page's one h1. */ page?: boolean; action?: ReactNode; children?: ReactNode}) {
  const Heading = page ? "h1" : "h2";
  const revealRef = useSiteReveal<HTMLElement>(sectionRef);
  return <section id={id} ref={revealRef} className="ds-sitesection" data-center={center || undefined} data-page={page || undefined}>
    {title && <header className="ds-sitesection__head">
      <div className="ds-sitesection__titles">
        {eyebrow && <span className="ds-site__eyebrow">{eyebrow}</span>}
        <Heading className="ds-sitesection__title">{title}</Heading>
      </div>
      {(text || action) && <div className="ds-sitesection__aside">
        {text && <p className="ds-sitesection__text">{text}</p>}
        {action && <div className="ds-site__actions">{action}</div>}
      </div>}
    </header>}
    {children && <div className="ds-sitesection__body">{children}</div>}
  </section>;
}

/** Nested archive groups reuse the native disclosure and load only on first open. */
export function SiteHistory({title, date, open, onReveal, children}: {
  title: string; date?: string; /** Open from the start, for a link that names this group. */ open?: boolean; onReveal?: () => void; children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const details = root.current?.querySelector("details");
    if (!details || !onReveal) return;
    const reveal = () => { if (details.open) onReveal(); };
    reveal();
    details.addEventListener("toggle", reveal);
    return () => details.removeEventListener("toggle", reveal);
  }, [onReveal]);
  return <div className="ds-sitehistory" ref={root}>
    <Collapsible arrow="end" open={open} title={<span><span>{title}</span>{date && <time dateTime={date}>{new Date(date).toLocaleDateString("en-GB", {
      day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
    })}</time>}</span>}>
      <div className="ds-site__actions">{children}</div>
    </Collapsible>
  </div>;
}

/** A row of cards: three side by side on a desktop, one column on a phone. */
export function SiteCards({children, columns = 3, alignActions}: {children: ReactNode; columns?: 2 | 3; alignActions?: boolean}) {
  return <div className="ds-sitecards" data-columns={columns} data-align-actions={alignActions || undefined}>{children}</div>;
}

/** What the product does, one thing per card: a 16:9 picture or loop, a title, two lines and one quiet action.
 *  A list of articles is SiteEntries (SiteBlog.tsx). */
export function SiteCard({media, title, text, action}: {media: ReactNode; title: string; text: string; action?: ReactNode}) {
  return <article className="ds-sitecard">
    <div className="ds-sitecard__media">{media}</div>
    <h3 className="ds-sitecard__title">{title}</h3>
    <p className="ds-sitecard__text">{text}</p>
    {action && <div className="ds-site__actions">{action}</div>}
  </article>;
}

/** Short points side by side, words only: steps in order (`numbered`), needs, or two ways to choose from. */
export function SitePoints({label, numbered, items}: {/** What the row is about, as a small heading. */ label?: string; numbered?: boolean; items: Array<{title: string; text: string; action?: ReactNode}>}) {
  const List = numbered ? "ol" : "ul";
  return <div className="ds-sitepoints">
    {label && <h3 className="ds-sitepoints__label">{label}</h3>}
    <List className="ds-sitepoints__row" data-count={items.length}>
      {items.map((it, index) => <li key={it.title} className="ds-sitepoint">
        <strong className="ds-sitecard__title">{numbered && <span className="ds-sitepoint__number" aria-hidden>{index + 1}</span>}{it.title}</strong>
        <p className="ds-sitepoint__text">{it.text}</p>
        {it.action && <div className="ds-site__actions">{it.action}</div>}
      </li>)}
    </List>
  </div>;
}

/** A band over a still: the case on the left, a list of links with a line each on the right. */
export function SiteBand({id, image, eyebrow, title, text, action, children, items = []}: {id?: string; image: string; eyebrow?: string; title: string; text?: string; action?: ReactNode; /** Under the words, such as a command to copy. */ children?: ReactNode; items?: Array<SiteLink & {text: string}>}) {
  const revealRef = useSiteReveal<HTMLElement>();
  return <section id={id} ref={revealRef} className="ds-siteband">
    <SiteImage className="ds-siteband__image" src={image}/>
    <div className="ds-siteband__inner">
      <div className="ds-siteband__words">
        {eyebrow && <span className="ds-site__eyebrow">{eyebrow}</span>}
        <h2 className="ds-siteband__title">{title}</h2>
        {text && <p className="ds-siteband__text">{text}</p>}
        {children}
        {action && <div className="ds-site__actions">{action}</div>}
      </div>
      {items.length > 0 && <ul className="ds-siteband__list">
        {items.map(it => <li key={it.href}><a className="ds-siteband__item" {...linkProps(it)}>
          <span className="ds-siteband__item-title">{it.label}<ArrowUpRight size={16} aria-hidden/></span>
          <span className="ds-siteband__item-text">{it.text}</span>
        </a></li>)}
      </ul>}
    </div>
  </section>;
}

/** A list of posts or downloads, two per row: a picture, the kind, a title, two lines and one action. */
export function SitePosts({children}: {children: ReactNode}) {
  return <div className="ds-siteposts">{children}</div>;
}

export function SitePost({thumb, kind, title, text, action}: {thumb: string; kind: string; title: string; text: string; action?: ReactNode}) {
  return <article className="ds-sitepost">
    <div className="ds-sitepost__thumb"><SiteImage src={thumb}/></div>
    <div className="ds-sitepost__words">
      <span className="ds-site__eyebrow">{kind}</span>
      <h3 className="ds-sitepost__title">{title}</h3>
      <p className="ds-sitepost__text">{text}</p>
      {action && <div className="ds-site__actions">{action}</div>}
    </div>
  </article>;
}

/** The foot of the page: the logo and a line, then link columns, then one quiet legal line. */
export function SiteFooter({brand, line, columns, legal}: {brand: ReactNode; line?: string; columns: Array<{title: string; links: SiteLink[]}>; legal?: ReactNode}) {
  const revealRef = useSiteReveal<HTMLElement>();
  return <footer ref={revealRef} className="ds-sitefooter">
    <div className="ds-sitefooter__top">
      <div className="ds-sitefooter__brand">{brand}{line && <p className="ds-sitefooter__line">{line}</p>}</div>
      {columns.map(c => <nav key={c.title} className="ds-sitefooter__col" aria-label={c.title}>
        <span className="ds-site__eyebrow">{c.title}</span>
        {c.links.map(l => <a key={l.href + l.label} className="ds-sitefooter__link" {...linkProps(l)}>{l.label}{l.external && <ArrowUpRight size={12} aria-hidden/>}</a>)}
      </nav>)}
    </div>
    {legal && <div className="ds-sitefooter__legal">{legal}</div>}
  </footer>;
}

/** The whole page: the column every part sits in. */
export function SitePage({children}: {children: ReactNode}) {
  return <div className="ds-site">{children}</div>;
}

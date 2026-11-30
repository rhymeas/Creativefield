import type {ReactNode} from "react";
import {ArrowUpRight} from "lucide-react";
import {useReducedMotion} from "./components";
import "./site.css";

/* The public landing page parts (README rule 78). A reading page, not a studio: one inset hero with a real
   film loop, sections with a title on the left and a short paragraph on the right, three-up cards, one band
   over a still, a list of posts and a quiet footer. Words come from the screen; looks live here only. */

export type SiteLink = {label: string; href: string; /** Opens another site in a new tab and shows a small arrow. */ external?: boolean};

const linkProps = (l: SiteLink) => l.external ? {href: l.href, target: "_blank", rel: "noreferrer"} : {href: l.href};

/** The landing's own top bar: the logo, a few section links and the actions at the end. Sticky, glass over the page. */
export function SiteNav({brand, brandHref, links, end}: {brand: ReactNode; brandHref: string; links: SiteLink[]; end?: ReactNode}) {
  return <header className="ds-sitenav">
    <a className="ds-sitenav__brand" href={brandHref} aria-label="CreativeField home">{brand}</a>
    <nav className="ds-sitenav__links" aria-label="Page">{links.map(l => <a key={l.href} className="ds-sitenav__link" {...linkProps(l)}>{l.label}</a>)}</nav>
    <div className="ds-sitenav__end">{end}</div>
  </header>;
}

/** The opening: a film loop inset from the window edge, one regular-weight headline at the bottom left over a flat scrim. */
export function SiteHero({video, poster, title, text, actions, caption}: {video: string; poster: string; title: string; text?: string; actions?: ReactNode; /** Where the footage comes from, quiet at the bottom right. */ caption?: ReactNode}) {
  const reduced = useReducedMotion();
  return <section className="ds-sitehero">
    <div className="ds-sitehero__media" aria-hidden>
      {reduced ? <img src={poster} alt=""/> : <video src={video} poster={poster} autoPlay muted loop playsInline preload="auto"/>}
    </div>
    <div className="ds-sitehero__words">
      <h1 className="ds-sitehero__title">{title}</h1>
      {text && <p className="ds-sitehero__text">{text}</p>}
      {actions && <div className="ds-site__actions">{actions}</div>}
    </div>
    {caption && <span className="ds-sitehero__caption">{caption}</span>}
  </section>;
}

/** One section of the page. `split`: the title on the left, the paragraph on the right; `center`: one centred statement. */
export function SiteSection({id, eyebrow, title, text, center, action, children}: {id?: string; eyebrow?: string; title: string; text?: string; center?: boolean; action?: ReactNode; children?: ReactNode}) {
  return <section id={id} className="ds-sitesection" data-center={center || undefined}>
    <header className="ds-sitesection__head">
      <div className="ds-sitesection__titles">
        {eyebrow && <span className="ds-site__eyebrow">{eyebrow}</span>}
        <h2 className="ds-sitesection__title">{title}</h2>
      </div>
      {(text || action) && <div className="ds-sitesection__aside">
        {text && <p className="ds-sitesection__text">{text}</p>}
        {action && <div className="ds-site__actions">{action}</div>}
      </div>}
    </header>
    {children && <div className="ds-sitesection__body">{children}</div>}
  </section>;
}

/** A row of cards: three side by side on a desktop, one column on a phone. */
export function SiteCards({children, columns = 3}: {children: ReactNode; columns?: 2 | 3}) {
  return <div className="ds-sitecards" data-columns={columns}>{children}</div>;
}

/** What the product does, one thing per card: a 16:9 picture or loop, a title, two lines and one quiet action. */
export function SiteCard({media, title, text, action}: {media: ReactNode; title: string; text: string; action?: ReactNode}) {
  return <article className="ds-sitecard">
    <div className="ds-sitecard__media">{media}</div>
    <h3 className="ds-sitecard__title">{title}</h3>
    <p className="ds-sitecard__text">{text}</p>
    {action && <div className="ds-site__actions">{action}</div>}
  </article>;
}

/** A band over a still: the case on the left, a list of links with a line each on the right. */
export function SiteBand({id, image, eyebrow, title, text, action, children, items}: {id?: string; image: string; eyebrow?: string; title: string; text?: string; action?: ReactNode; /** Under the words, such as a command to copy. */ children?: ReactNode; items: Array<SiteLink & {text: string}>}) {
  return <section id={id} className="ds-siteband">
    <img className="ds-siteband__image" src={image} alt="" aria-hidden/>
    <div className="ds-siteband__inner">
      <div className="ds-siteband__words">
        {eyebrow && <span className="ds-site__eyebrow">{eyebrow}</span>}
        <h2 className="ds-siteband__title">{title}</h2>
        {text && <p className="ds-siteband__text">{text}</p>}
        {children}
        {action && <div className="ds-site__actions">{action}</div>}
      </div>
      <ul className="ds-siteband__list">
        {items.map(it => <li key={it.href}><a className="ds-siteband__item" {...linkProps(it)}>
          <span className="ds-siteband__item-title">{it.label}<ArrowUpRight size={16} aria-hidden/></span>
          <span className="ds-siteband__item-text">{it.text}</span>
        </a></li>)}
      </ul>
    </div>
  </section>;
}

/** A list of posts or downloads, two per row: a picture, the kind, a title, two lines and one action. */
export function SitePosts({children}: {children: ReactNode}) {
  return <div className="ds-siteposts">{children}</div>;
}

export function SitePost({thumb, kind, title, text, action}: {thumb: string; kind: string; title: string; text: string; action?: ReactNode}) {
  return <article className="ds-sitepost">
    <img className="ds-sitepost__thumb" src={thumb} alt="" loading="lazy"/>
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
  return <footer className="ds-sitefooter">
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

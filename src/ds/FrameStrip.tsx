import { Meta } from "./components";

/* FrameStrip: a row of labelled pictures that explain one result, such as what a model was given and what it
   made first. Each picture opens in the full view; the label sits under it as an L3 caption. */
export function FrameStrip({ label, items }: { label: string; items: Array<{ src: string; label: string }> }) {
  return (
    <figure className="ds-framestrip" aria-label={label}>
      <figcaption className="ds-framestrip__title">{label}</figcaption>
      <div className="ds-framestrip__row">
        {items.map((item) => (
          <span key={item.label} className="ds-framestrip__item">
            <img src={item.src} alt={item.label} loading="lazy" />
            <Meta>{item.label}</Meta>
          </span>
        ))}
      </div>
    </figure>
  );
}

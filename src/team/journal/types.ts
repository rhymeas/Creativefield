import type {ArticleBlock} from "../../ds";

/** One journal post on the landing page (#home/journal/<slug>). Words and media only; SiteArticle draws it. */
export type JournalPost = {
  slug: string;
  kind: "Case study" | "Guide" | "Work in progress" | "Release notes";
  /** The part of the studio a guide is about; shown in place of the kind. */
  area?: string;
  /** Shown as written, e.g. "29 November 2026". */
  date: string;
  title: string;
  lead: string;
  /** The picture in the journal list. */
  thumb: string;
  /** A short silent loop that plays in the list while the card is pointed at. */
  loop?: string;
  /** A state shown beside the kind, only for unfinished work. */
  state?: string;
  blocks: ArticleBlock[];
};

export const JOURNAL_MEDIA = "/examples/journal";

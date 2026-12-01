import type {ArticleBlock} from "../../ds";

/** One journal post on the landing page (#home/journal/<slug>). Words and media only; SiteArticle draws it. */
export type JournalPost = {
  slug: string;
  kind: "Case study" | "Guide" | "Work in progress" | "Release notes";
  /** Shown as written, e.g. "29 November 2026". */
  date: string;
  title: string;
  lead: string;
  /** The picture in the journal list. */
  thumb: string;
  /** A state shown beside the kind, only for unfinished work. */
  state?: string;
  blocks: ArticleBlock[];
};

export const JOURNAL_MEDIA = "/examples/journal";

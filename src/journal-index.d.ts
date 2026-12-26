declare module "virtual:journal-index" {
  export const areas: Record<string,string | undefined>;
  const entries: Array<Pick<import("./team/journal/types").JournalPost, "slug" | "title" | "lead" | "thumb" | "kind" | "loop">>;
  export default entries;
}

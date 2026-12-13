declare module "virtual:journal-index" {
  const entries: Array<Pick<import("./team/journal/types").JournalPost, "slug" | "title" | "lead" | "thumb" | "kind">>;
  export default entries;
}

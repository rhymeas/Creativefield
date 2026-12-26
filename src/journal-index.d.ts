declare module "virtual:journal-index" {
  const entries: Array<import("./team/journal/topics").BlogEntry>;
  export default entries;
}

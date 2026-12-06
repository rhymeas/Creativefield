/* Served by scripts/workflow-index-plugin.ts: the id, version, control ids and output contract kind of every native workflow. */
declare module "virtual:workflow-index" {
  const rows: {id: string; version: string; controls: string[]; contract?: string; keepsDraft?: true; draftTwoK?: string; quality?: string[]}[];
  export default rows;
}

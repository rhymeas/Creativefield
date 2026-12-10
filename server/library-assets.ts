/* The workspace's library pictures (2026-12-02, user: "they always have to stay in one place and be just reused
   smartly"): a saved material's picture and its extracted swatch, and a saved style's pictures, are shared by every
   project of the workspace; so are the pictures and clips in a quick-access box (2026-12-09). A run or a part reading in any project may use them where they are, so nothing is copied
   into each project. Every other picture still has to belong to the run's own project. */
import type {Pool,PoolClient} from "pg";

/** SQL condition on assets `a` ($1 workspace, the project parameter given): in the project, or a library picture. */
export function inProjectOrLibrary(projectParam:string){
  return `(a.project_id=${projectParam} OR EXISTS(SELECT 1 FROM elements e WHERE e.workspace_id=a.workspace_id AND e.kind IN ('material','style','box')
    AND (e.settings->>'swatch'=a.id::text OR EXISTS(SELECT 1 FROM element_assets ea WHERE ea.workspace_id=e.workspace_id AND ea.element_id=e.id AND ea.asset_id=a.id))))`;
}

/** One picture of this project or of the workspace's library, with the columns asked for; undefined when neither. */
export async function projectOrLibraryAsset<T=Record<string,unknown>>(db:Pool|PoolClient,workspaceId:string,projectId:string,assetId:string,columns:string):Promise<T|undefined>{
  return (await db.query(`SELECT ${columns} FROM assets a WHERE a.workspace_id=$1 AND a.id=$2 AND ${inProjectOrLibrary("$3")}`,[workspaceId,assetId,projectId])).rows[0] as T|undefined;
}

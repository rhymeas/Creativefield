/* OpenJutsu Flash (local worker): the compiled graph's last steps before submission.
   The loader reads the whole padded source, and the positional role repair is added when the worker has its node. */
import type {CapabilityBundle} from "../src/capabilities/types";
import {loadWholeOpenJutsuFlashSource} from "./openjutsu-flash-timeline";
import {addOpenJutsuRoleRepair,OPENJUTSU_ROLE_RESOLVER,openJutsuRoleOrder} from "./openjutsu-role-repair";

type Graph=Parameters<typeof addOpenJutsuRoleRepair>[0];

/** `hasNode` asks the live worker, so a stale worker inventory cannot break normal submissions. */
export async function prepareOpenJutsuFlashGraph<G extends Graph>(graph:G,manifest:CapabilityBundle["manifest"],runId:string,hasNode:(nodeClass:string)=>Promise<boolean>):Promise<G>{
  const longest=manifest.controls?.find(control=>control.id==="source_seconds")?.max;
  loadWholeOpenJutsuFlashSource(graph as any,manifest.inputs.find(input=>input.id==="source_video")?.binding,runId,typeof longest==="number"?longest:undefined);
  const order=openJutsuRoleOrder(graph);
  if(!order||!await hasNode(OPENJUTSU_ROLE_RESOLVER))return graph;
  return addOpenJutsuRoleRepair(graph,order) as G;
}

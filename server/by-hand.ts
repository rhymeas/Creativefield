// What the app can never install: the screens leave such a tool out (src/team/unrunnable-tools.ts).
import type {CapabilityBundle} from "../src/capabilities/types";
import {ownPackProviding, ownPacks} from "./engine/own-packs";
import {installPlan, sources} from "./model-install";

/** The manifest with `byHand` on every node and file this app cannot install (installPlan calls them manual). */
export function markByHand<T extends CapabilityBundle["manifest"]>(manifest: T, packs = ownPacks()): T {
  /* Asked of a ComfyUI that has nothing: every part without a download is named. */
  const {manual} = installPlan({manifest} as CapabilityBundle, {online: true, nodes: [], models: [], credentials: []});
  return {...manifest, routes: manifest.routes.map(route => ({...route, requirements: (route.requirements ?? []).map(need =>
    need.kind === "node" && !sources.nodes[need.name] && !ownPackProviding(need.name, packs) || need.kind === "model" && manual.includes(need.name) ? {...need, byHand: true} : need)}))};
}

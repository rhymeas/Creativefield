// What the app can never install: the screens leave such a tool out (src/team/unrunnable-tools.ts).
import type {CapabilityBundle} from "../src/capabilities/types";
import {ownPackProviding, ownPacks} from "./engine/own-packs";
import {sources} from "./model-install";

/** The manifest with `byHand` on every node this app cannot install (installPlan calls them manual). */
export function markByHand<T extends CapabilityBundle["manifest"]>(manifest: T, packs = ownPacks()): T {
  return {...manifest, routes: manifest.routes.map(route => ({...route, requirements: (route.requirements ?? []).map(need =>
    need.kind === "node" && !sources.nodes[need.name] && !ownPackProviding(need.name, packs) ? {...need, byHand: true} : need)}))};
}

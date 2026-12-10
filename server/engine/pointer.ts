// Which engine runtime is active and which one is kept for going back (,).
// engine.json {active, previous}: never more than these two runtimes stay on disk.
//   install of a new id:  active -> previous, new id -> active, every other runtime folder deleted
//   install of the active id again: previous stays as it is
//   rollback: active and previous swap (rollback.ts)
//   a switch whose runtime failed its check and returned: only the working one stays ({active}, dropBroken)
// Pure functions only; the files are read and written by the callers.
import type {EngineManifest} from "./manifest";

export type Pointer = {active?: string; previous?: string};

/** The pointer after `engine` passed its check and became the active runtime. */
export function afterInstall(pointer: Pointer, engine: string): Pointer {
  return {active: engine, previous: pointer.active && pointer.active !== engine ? pointer.active : pointer.previous === engine ? undefined : pointer.previous};
}

/** The pointer with active and previous swapped; undefined when there is nothing to go back to. */
export function swapped(pointer: Pointer): Pointer | undefined {
  return pointer.active && pointer.previous && pointer.previous !== pointer.active ? {active: pointer.previous, previous: pointer.active} : undefined;
}

/** Runtime folder names that must be deleted: everything except the active and the previous one. */
export function staleRuntimes(names: string[], pointer: Pointer): string[] {
  return names.filter(name => name !== pointer.active && name !== pointer.previous);
}

/** The newer engine the manifest offers, or undefined: nothing installed, already on it, or it is the previous runtime
 *  still on disk (going back covers that without a download; one action per thing). */
export function updateOffer(pointer: Pointer, manifest: Pick<EngineManifest, "engine">): {from: string; to: string} | undefined {
  return pointer.active && pointer.active !== manifest.engine && pointer.previous !== manifest.engine ? {from: pointer.active, to: manifest.engine} : undefined;
}

/** The pointer after the switch away from `pointer.active` failed and it returned to the active one: the other runtime
 *  failed its check, so it is no longer kept for going back. */
export function dropBroken(pointer: Pointer): Pointer {
  return {active: pointer.active};
}

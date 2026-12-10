import { noteRunWait } from "./run-wait-hint";

/** A still whose model sharpens small faces after it is published (manifest `faceRefine`, server/face-refine-later.ts)
 *  first arrives as made; the sharpened copy goes in front of the run's outputs a little later. FotoField places the
 *  first output the moment the run ends, so it waited here for the copy: while the output's record still says
 *  "after_publish" it asks again, then reads the run once more. Never longer than the refine's own hold (4 min); a
 *  refine that keeps nothing leaves the still as made. */
export const REFINE_WAIT_MS = 4 * 60_000;
type RunLike = { state: string; output_ids: string[] };
type AssetLike = { metadata?: { faceEyeRefine?: { reason?: string } } | null };

export async function withRefinedOutput<T extends RunLike>(done: T | null, readRun: () => Promise<T>, readAsset: (id: string) => Promise<AssetLike>, alive: () => boolean,
  o: { pollMs?: number; maxMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}): Promise<T | null> {
  if (!done || done.state !== "succeeded" || !done.output_ids[0]) return done;
  const now = o.now ?? Date.now, sleep = o.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const first = done.output_ids[0], pending = async () => (await readAsset(first).catch(() => ({}) as AssetLike)).metadata?.faceEyeRefine?.reason === "after_publish";
  if (!(await pending())) return done;
  const until = now() + (o.maxMs ?? REFINE_WAIT_MS);
  noteRunWait({ state: "pending", waiting: "faces" });
  try {
    while (alive() && now() < until && await pending()) await sleep(o.pollMs ?? 1000);
    return alive() ? await readRun().catch(() => done) : null;
  } finally { noteRunWait({ state: "succeeded" }); }
}

// The one answer to "is CreativeField being set up right now", for every screen (problems.ts, ImageStudio.tsx, the
// Jobs button): the server's timeline while it installs or connects the engine, nothing otherwise.
import {platform} from "../platform/bridge";
import {workspacePath, type Call} from "./api";
import type {SetupTimelineView} from "./engine-install";

let current: SetupTimelineView | undefined;
const listeners = new Set<() => void>();
/** CreativeField's own engine is set up on this computer. */
let own = false;
export const ownEngine = () => own;
export const setupTimeline = () => current;
export const SETUP_FAILED = "CreativeField could not finish setting up.";
export const setupLineOf = (at: SetupTimelineView | undefined) => !at ? undefined : at.failed ? SETUP_FAILED : `CreativeField is being set up: ${at.headline}.`;
export const setupRunning = () => setupLineOf(current);
/** Brings the setup window back (OnboardingGate listens). */
export const SHOW_SETUP = "cf:show-setup";
export const showSetup = () => { window.dispatchEvent(new Event(SHOW_SETUP)); };
export const followSetup = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

const EVERY_MS = 3000;
let stopCurrent = () => {};
/** Reads the engine now and, while a setup runs, again every few seconds. One watch at a time. */
export function watchSetup(call: Call, workspaceId: string) {
  stopCurrent();
  let live = true, timer: ReturnType<typeof setTimeout> | undefined;
  const read = async () => {
    const next = await call<{state?: string; timeline?: SetupTimelineView | null}>(workspacePath(workspaceId, "engine"), "GET")
      .then(view => { own = view.state === "ready"; return view.timeline?.active || view.timeline?.failed ? view.timeline : undefined; }, () => current);
    if (!live) return;
    /* Every read is a new object: only a real change redraws the screens that follow. */
    if (JSON.stringify(next) !== JSON.stringify(current)) { current = next; void platform.busy?.("setup", !!current?.active); listeners.forEach(listener => listener()); }
    if (current) timer = setTimeout(() => void read(), EVERY_MS);
  };
  void read();
  return stopCurrent = () => { live = false; clearTimeout(timer); };
}

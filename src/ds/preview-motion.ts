import {useSyncExternalStore} from "react";
import {connection, conserveData} from "../web-loading";

// Read before the first paint so a still-only visit never starts a video request.
const motion = typeof window === "undefined" ? undefined : window.matchMedia?.("(prefers-reduced-motion: reduce)");
function watchMotion(sync: () => void) {
  motion?.addEventListener("change", sync);
  return () => motion?.removeEventListener("change", sync);
}
function watchNetwork(sync: () => void) {
  const network = connection();
  network?.addEventListener?.("change", sync);
  return () => network?.removeEventListener?.("change", sync);
}
const initial = () => false;
const prefersStill = () => motion?.matches ?? false;
export function useReducedMotion() {
  return useSyncExternalStore(watchMotion, prefersStill, initial);
}
export function useStillPreviews() {
  const reduced = useReducedMotion();
  const limited = useSyncExternalStore(watchNetwork, conserveData, initial);
  return limited || reduced;
}

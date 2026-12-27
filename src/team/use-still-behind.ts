// While a long window like the setup is open, nothing behind it keeps playing: films under its blurred backdrop cost
// graphics time and memory for as long as it stays (measured 2026-12-27). What was stopped goes on afterwards.
import {useEffect} from "react";

export function stillBehind(open: boolean, doc: Document = document) {
  if (!open) return undefined;
  const stopped = new Set<HTMLVideoElement>();
  const still = (video: HTMLVideoElement) => { if (!video.closest("dialog, [role=dialog]") && !video.paused) { video.pause(); stopped.add(video); } };
  const onPlay = (event: Event) => { const video = event.target as HTMLVideoElement; if (video.tagName === "VIDEO") still(video); };
  doc.documentElement?.setAttribute("data-still-behind", "");
  doc.addEventListener("play", onPlay, true);
  doc.querySelectorAll("video").forEach(still);
  return () => { doc.documentElement?.removeAttribute("data-still-behind"); doc.removeEventListener("play", onPlay, true); stopped.forEach(video => { if (video.isConnected) void video.play()?.catch(() => {}); }); };
}

export const useStillBehind = (open: boolean) => useEffect(() => stillBehind(open), [open]);

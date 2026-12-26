import {useEffect, useRef} from "react";
import {useNearScreen} from "./use-near-screen";
import {useReducedMotion} from "./preview-motion";

/**
 * A video in a feed, tile or thumbnail (rule 68): nothing loads until it is near the screen, a looping
 * preview plays only while it is visible, and reduced motion keeps it still. With `controls` it loads
 * its first frame near the screen and waits for the viewer to press play.
 * `playing` hands a loop to a pause button: false holds it, true plays it even under reduced motion.
 */
export function LazyVideo({src, poster, label, controls, autoPlay = true, playing, className, draggable}: {src: string; poster?: string; label?: string; controls?: boolean; autoPlay?: boolean; playing?: boolean; className?: string; draggable?: boolean}) {
  const video = useRef<HTMLVideoElement>(null);
  const reduced = useReducedMotion();
  const near = useNearScreen(video);
  const loops = !controls && autoPlay && (playing ?? !reduced);
  useEffect(() => { if (playing === false) video.current?.pause(); }, [playing]);
  useEffect(() => {
    const el = video.current;
    if (!el || typeof IntersectionObserver === "undefined" || !loops) return;
    const player = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void el.play().catch(() => {});
      else el.pause();
    }, {threshold: 0.1});
    player.observe(el);
    return () => player.disconnect();
  }, [loops, src]);
  // The player may have seen the tile before its source arrived; start it once the source is there.
  useEffect(() => {
    const el = video.current;
    if (!near || !el || !loops) return;
    const r = el.getBoundingClientRect();
    if (r.bottom > 0 && r.top < innerHeight) void el.play().catch(() => {});
  }, [near, loops, src]);
  // A still tile shows its first frame, not black (Safari paints nothing for preload="metadata" alone).
  const shown = near ? (poster || src.includes("#") ? src : `${src}#t=0.1`) : undefined;
  return <video ref={video} className={className} src={shown} data-preview-src={src} poster={poster} muted={!controls} loop={!controls} controls={controls} playsInline preload={near ? "metadata" : "none"} draggable={draggable} aria-label={label} aria-hidden={label ? undefined : true}/>;
}

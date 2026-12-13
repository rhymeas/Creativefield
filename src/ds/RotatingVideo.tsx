import {useState} from "react";
import {useReducedMotion, useStillPreviews} from "./preview-motion";

/* A hero video plays the clips of the set in turn, each once, then starts over. A single clip loops.
   The app turns the list on every page load, so each visit opens on a different clip. */
export function RotatingVideo({srcs, poster}: {srcs:string[]; poster?:string}) {
  const reduced = useReducedMotion();
  const still = useStillPreviews();
  const [turn, setTurn] = useState(0);
  if (!srcs.length) return null;
  if (poster && still) return <img className="ds-rotvid" src={poster} alt=""/>;
  const several = srcs.length > 1 && !reduced;
  const position = turn % srcs.length;
  return <video key={position} className="ds-rotvid" src={srcs[position]} poster={position === 0 ? poster : undefined}
    muted autoPlay={!reduced} loop={!several} onEnded={several ? () => setTurn(value => value + 1) : undefined}
    playsInline preload="auto" aria-hidden/>;
}

import React from "react";
import {AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame} from "remotion";
import type {Rect} from "../camera";
import {Pane, Still, area, contain} from "../pane";
import {Stage, type FilmProps, type Take} from "../parts";
import {MOVE, clamp, type FrameName} from "../theme";
import data from "../takes/light-direction.json";

const take = data as unknown as Take, m = take.marks;
/** The light section of the tool panel, from its name to the button. */
const controls: Rect = {x: 46, y: 498, w: 284, h: 276};
const controlsTall: Rect = {x: 48, y: 518, w: 280, h: 256};
const PANEL = "#121316";
const FLAT = "src/ld-flat.png", LEFT = "src/ld-left.png", RIGHT = "src/ld-right.png";

// Film frame to recording frame: the hand keeps its pace, each run is one cut; the button's hover note is skipped.
const time: [number, number][] = [[45, m.grab.f - 16], [62, m.grab.f], [106, m.leftSet.f], [121, m.leftPress.f - 20], [122, m.leftPress.f - 6], [142, m.leftPress.f], [150, m.leftPress.f + 7], [168, m.leftPress.f + 22],
  [240, m.grab2.f - 18], [258, m.grab2.f], [304, m.rightSet.f], [317, m.rightPress.f - 20], [318, m.rightPress.f - 6], [330, m.rightPress.f], [338, m.rightPress.f + 7], [352, m.rightPress.f + 20]];

/** The face large: where it sits in the square pictures, and how large the picture is drawn in each frame. */
const Close: React.FC<{frame: FrameName}> = ({frame}) => {
  const f = useCurrentFrame(), {w, h} = area(frame);
  const size = (frame === "wide" ? w : h * 1.45) * interpolate(f, [465, 548], [1, 1.04], clamp);
  const style: React.CSSProperties = {position: "absolute", width: size, height: size, left: w / 2 - size * 0.5, top: h / 2 - size * 0.34};
  const wipe = (from: number) => {
    const p = interpolate(f, [from, from + 13], [0, 1], {...clamp, easing: MOVE}), edge = p * 125 - 12;
    const mask = p >= 1 ? undefined : `linear-gradient(100deg, #000 ${edge - 12}%, transparent ${edge}%)`;
    return {...style, WebkitMaskImage: mask, maskImage: mask, opacity: p > 0 ? 1 : 0};
  };
  return <AbsoluteFill style={{overflow: "hidden", height: h}}>
    <Img src={staticFile(RIGHT)} style={style}/>
    {f < 532 && <Img src={staticFile(LEFT)} style={wipe(490)}/>}
    {f >= 518 && <Img src={staticFile(RIGHT)} style={wipe(518)}/>}
  </AbsoluteFill>;
};

const Scenes: React.FC<{frame: FrameName}> = ({frame}) => {
  const f = useCurrentFrame(), {w, h} = area(frame), full = {x: 0, y: 0, w, h}, tall = frame === "phone", wide = frame === "wide";
  // While the hand works: the picture large on one side, the light control on the other (under it in the tall frame).
  const picture = wide ? {x: 0, y: 0, w: 940, h} : tall ? {x: 0, y: 0, w, h: 540} : {x: 0, y: 0, w: 600, h};
  const control = wide ? {x: 956, y: 0, w: w - 956, h} : tall ? {x: 0, y: 550, w, h: h - 550} : {x: 604, y: 0, w: w - 604, h};
  // The section cuts the hint line off under the readout: a strip in the panel's own colour covers it.
  const look = tall ? controlsTall : controls, box = contain(look, control), at = box.h / look.h;
  const hint: React.CSSProperties = {position: "absolute", left: box.x, width: box.w, top: box.y + (680 - look.y) * at, height: 22 * at, background: PANEL};
  const drag = (img: string) => <>
    <Still img={img} room={picture}/>
    <Pane frame={frame} room={control} look={look} name="light-direction" take={take} time={time} pointer={[52, 100000]}/>
    <div style={hint}/>
  </>;
  // Both results at the same size: side by side, on top of each other in the tall frame.
  const one = tall ? {x: 0, y: 0, w, h: (h - 12) / 2} : {x: 0, y: 0, w: (w - 16) / 2, h};
  const two = tall ? {...one, y: (h + 12) / 2} : {...one, x: (w + 16) / 2};
  if (f < 45) return <Still img={FLAT} room={full}/>;
  if (f < 168) return drag(FLAT);
  if (f < 240) return <Still img={LEFT} room={full}/>;
  if (f < 352) return drag(LEFT);
  if (f < 405) return <Still img={RIGHT} room={full}/>;
  if (f < 465) return <><Still img={LEFT} room={one} fill={tall ? 0.08 : undefined}/><Still img={RIGHT} room={two} fill={tall ? 0.08 : undefined}/></>;
  if (f < 548) return <Close frame={frame}/>;
  return <Still img={RIGHT} room={full}/>;
};

export const frames = 600;
/** Drag the light, press and judge the new shadow, compare the two sides. */
export const steps: [number, number][] = [[45, 128], [128, 232], [405, 547]];
export const thumb = 200;
export const compare = {before: LEFT, after: RIGHT};
export const Film: React.FC<FilmProps> = ({frame}) => <Stage frame={frame} win={area(frame)} shots={[{at: 0, look: {x: 0, y: 0, ...area(frame)}}]} logoAt={550} lines={[
  {at: 0, text: "One portrait in flat, soft light."},
  {at: 48, text: "Drag the light to the left."},
  {at: 128, text: "Press Generate image."},
  {at: 244, text: "Then drag it to the right."},
  {at: 410, text: "The shadow changes sides."},
]}>
  <AbsoluteFill><Scenes frame={frame}/></AbsoluteFill>
</Stage>;

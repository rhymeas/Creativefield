import React from "react";
import {AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame} from "remotion";
import type {Rect} from "../camera";
import {Pane, Still, area, contain} from "../pane";
import {Hide, Stage, type FilmProps, type Take} from "../parts";
import {MOVE, clamp, type FrameName} from "../theme";
import data from "../takes/clean-cutout.json";

const take = data as unknown as Take, m = take.marks;
const photo = m.picture0.box!;
/** The toolbar that opens under a selected picture, whole. */
const toolbar: Rect = {x: 499, y: 680, w: 442, h: 42};
/** The plain ground the finished cutout is laid on. */
const GROUND = "#e9e5de";

// Film frame to recording frame: the hand keeps its pace, the wait for the run is cut.
const [select, , press] = take.events.map(e => e.f);
const time: [number, number][] = [[45, select - 26], [64, select], [74, select + 12], [84, m.scissors.f - 24], [112, m.scissors.f + 20], [138, press - 4],
  [148, press + 6], [186, press + 30]];

const Scenes: React.FC<{frame: FrameName}> = ({frame}) => {
  const f = useCurrentFrame(), {w, h} = area(frame), full = {x: 0, y: 0, w, h}, wide = frame === "wide";
  const half = {x: 0, y: 0, w: (w - 16) / 2, h}, other = {...half, x: (w + 16) / 2};
  // While the hand works: the toolbar large under the picture; the wide frame cuts the picture to head and shoulders.
  const bar = w * toolbar.h / toolbar.w;
  const picture = wide ? {x: 0, y: 0, w, h: h - bar - 12} : {x: 0, y: 0, w, h: h - 150};
  const control = wide ? {x: 0, y: h - bar, w, h: bar} : {x: 10, y: h - 140, w: w - 20, h: 130};
  // Before and after at the same size: side by side, on top of each other in the tall frame.
  const before = frame === "phone" ? {x: 0, y: 0, w, h: (h - 12) / 2} : half, after = frame === "phone" ? {...before, y: (h + 12) / 2} : other;
  // The tall frame stacks them across its full width, each cut to head and shoulders.
  const fill = frame === "phone" ? 0.1 : undefined;
  const show = (room: Rect, look: Rect, radius?: number) => <Pane frame={frame} room={room} look={look} radius={radius} name="clean-cutout" take={take} time={time} pointer={[46, 100000]}><Hide from={-20} areas={[{x: 0, y: 722, w: 1440, h: 88}]}/></Pane>;
  if (f < 45) return <Still img="src/cc-photo.png" room={full}/>;
  if (f < 76) return show(full, {x: photo.x - 6, y: photo.y - 6, w: photo.w + 12, h: photo.h + 12});
  if (f < 186) return <>
    <Still img="src/cc-photo.png" room={picture} fill={wide ? 0.1 : undefined}/>
    {show(control, toolbar, 13)}
  </>;
  if (f < 270) return <>
    <Still img="src/cc-photo.png" room={before} fill={fill}/>
    <Still img="src/cc-cutout-card.png" room={after} fill={fill}/>
  </>;
  // The cutout on the light ground grows from its half to the whole frame, then the camera takes the loose hair.
  const grow = interpolate(f, [322, 352], [0, 1], {...clamp, easing: MOVE}), card = fill === undefined ? contain({w: 1, h: 1}, after) : after;
  const side = Math.max(card.w, card.h), from = {x: card.x + (card.w - side) / 2, y: card.y + (card.h - side) * (fill ?? 0.5), w: side};
  const mix = (a: number, b: number) => a + (b - a) * grow;
  const ground = {x: mix(card.x, 0), y: mix(card.y, 0), w: mix(card.w, w), h: mix(card.h, h)}, whole = contain({w: 1, h: 1}, full);
  const near = interpolate(f, [368, 400, 452, 486], [0, 1, 1, 0], {...clamp, easing: MOVE});
  // Close up: the hair and the face, the picture's own left edge of ground continuing into the frame.
  const size = frame === "wide" ? w * 0.9 : h * 1.5, tx = w / 2 - size * 0.4, ty = h / 2 - size * 0.3;
  const k = (a: number, b: number) => a + (b - a) * near;
  const pic = {x: k(mix(from.x, whole.x), tx), y: k(mix(from.y, whole.y), ty), s: k(mix(from.w, whole.w), size)};
  return <>
    {f < 352 && <Still img="src/cc-photo.png" room={before} fill={fill}/>}
    <div style={{position: "absolute", left: ground.x, top: ground.y, width: ground.w, height: ground.h, background: GROUND, borderRadius: 14 * (1 - grow), overflow: "hidden"}}>
      <Img src={staticFile("src/cc-cutout-light.png")} style={{position: "absolute", left: pic.x - ground.x, top: pic.y - ground.y, width: pic.s, height: pic.s}}/>
    </div>
  </>;
};

export const frames = 540;
/** Select the photo, press the button, judge the hair on a plain ground. */
export const steps: [number, number][] = [[45, 110], [112, 268], [306, 450]];
export const thumb = 530;
export const compare = {before: "src/cc-photo.png", after: "src/cc-cutout-light.png"};
export const Film: React.FC<FilmProps> = ({frame}) => <Stage frame={frame} win={area(frame)} shots={[{at: 0, look: {x: 0, y: 0, ...area(frame)}}]} logoAt={490} lines={[
  {at: 0, text: "Loose hair against an evening sky."},
  {at: 48, text: "Select the photo on the canvas."},
  {at: 92, text: "Press Remove background."},
  {at: 190, text: "The cutout lands beside it."},
  {at: 276, text: "A light ground shows every edge."},
]}>
  <AbsoluteFill><Scenes frame={frame}/></AbsoluteFill>
</Stage>;

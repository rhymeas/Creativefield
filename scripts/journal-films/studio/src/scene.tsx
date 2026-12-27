// What the Canvas films share: a picture in full, pictures in a row, and the split frame with the finished picture on one
// side and the recorded control on the other. `scenes` binds them to one film's recording and time map.
import React from "react";
import {AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame} from "remotion";
import type {Rect} from "./camera";
import {area, contain, Pane} from "./pane";
import {Card, Hide, type Take} from "./parts";
import {C, MOVE, clamp, type FrameName} from "./theme";

/** A picture in full: its size, and the colour of its own ground where it has one. */
export type Picture = {img: string; w: number; h: number; ground?: string};
// A studio ground is never one white: the picture edges fade into the ground around them, so no frame line shows.
const FADE = "linear-gradient(90deg, transparent, #000 4%, #000 96%, transparent), linear-gradient(transparent, #000 4%, #000 96%, transparent)";
/** One picture whole inside a box; a studio ground fills the box to its edges. */
export const Shot: React.FC<{box: Rect; picture: Picture; radius?: number}> = ({box, picture, radius = 0}) => {
  const inner = contain(picture, {x: 0, y: 0, w: box.w, h: box.h});
  return <div style={{position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, overflow: "hidden", borderRadius: radius, background: picture.ground}}>
    <Img src={staticFile(picture.img)} style={{position: "absolute", left: inner.x, top: inner.y, width: inner.w, height: inner.h, borderRadius: picture.ground ? 0 : radius, ...(picture.ground ? {maskImage: FADE, maskComposite: "intersect", WebkitMaskImage: FADE, WebkitMaskComposite: "source-in"} : {})}}/>
  </div>;
};
export const whole = (frame: FrameName): Rect => ({x: 0, y: 0, ...area(frame)});
export const Full: React.FC<{frame: FrameName; picture: Picture}> = ({frame, picture}) => <Shot box={whole(frame)} picture={picture}/>;
/** Finished pictures side by side, each as large as its column allows. */
export const Row: React.FC<{frame: FrameName; pictures: Picture[]; stack?: boolean}> = ({frame, pictures, stack}) => {
  const {w, h} = area(frame), gap = 16, n = pictures.length, tall = stack && w / h < 1.2;
  const cw = tall ? w - 2 * gap : (w - (n + 1) * gap) / n, ch = tall ? (h - (n + 1) * gap) / n : h - 2 * gap;
  return <AbsoluteFill style={{background: C.page}}>
    {pictures.map((picture, i) => {
      const cell = {x: tall ? gap : gap + i * (cw + gap), y: tall ? gap + i * (ch + gap) : gap, w: cw, h: ch};
      return <Shot key={picture.img} box={contain(picture, cell)} picture={picture} radius={16}/>;
    })}
  </AbsoluteFill>;
};
// The finished picture stays whole on one side (on top in the tall frame) while the hand works on the other.
export const ROOMS = {
  wide: {still: {x: 30, y: 30, w: 1000, h: 880}, work: {x: 1060, y: 20, w: 830, h: 900}},
  phone: {still: {x: 20, y: 16, w: 1040, h: 520}, work: {x: 20, y: 552, w: 1040, h: 596}},
  step: {still: {x: 16, y: 20, w: 620, h: 860}, work: {x: 652, y: 20, w: 532, h: 860}},
};
/** The scenes that show the recorded app of one film. */
export function scenes(name: string, take: Take, time: [number, number][]) {
  const Work: React.FC<{frame: FrameName; room: Rect; look: Rect; children?: React.ReactNode}> = ({frame, room, look, children}) =>
    <Pane frame={frame} room={room} look={look} name={name} take={take} time={time} radius={8}>{children}</Pane>;
  /** The plus button of the board on top, and under it the tiles of the menu it opens, close enough to read. */
  const Insert: React.FC<{room: Rect; frame: FrameName; rows: number; open: number}> = ({room, frame, rows, open}) => {
    const f = useCurrentFrame(), bar = room.h * 0.14, gap = 24;
    return <>
      <Work frame={frame} room={{x: room.x, y: room.y, w: room.w, h: bar}} look={{x: 557, y: 96, w: 340, h: 40}}/>
      {f >= open && <Work frame={frame} room={{x: room.x, y: room.y + bar + gap, w: room.w, h: room.h - bar - gap}} look={{x: 423, y: rows, w: 314, h: 250}}/>}
    </>;
  };
  const Split: React.FC<{frame: FrameName; picture: Picture; look?: Rect; children?: React.ReactNode}> = ({frame, picture, look, children}) => <>
    <Shot box={contain(picture, ROOMS[frame].still)} picture={picture} radius={14}/>
    {look ? <Work frame={frame} room={ROOMS[frame].work} look={look}>{children}</Work> : children}
  </>;
  /** The finished card in the app grows until it fills the frame: opaque all the way, no crossfade. */
  const Grow: React.FC<{frame: FrameName; look: Rect; box: Rect; picture: Picture; at: [number, number]; hide?: Rect[]}> = ({frame, look, box, picture, at, hide = []}) => {
    const f = useCurrentFrame(), full = whole(frame), pane = contain(look, full), k = pane.w / look.w;
    const t = interpolate(f, at, [0, 1], {...clamp, easing: MOVE}), mix = (a: number, b: number) => a + (b - a) * t;
    const from = {x: pane.x + (box.x - look.x) * k, y: pane.y + (box.y - look.y) * k, w: box.w * k, h: box.h * k}, to = picture.ground ? full : contain(picture, full);
    return <>
      <Work frame={frame} room={full} look={look}><Hide from={-20} areas={hide}/>{f < at[0] ? <Card box={box} from={at[0] - 14} looks={[{at: 0, img: picture.img}]}/> : <Hide from={at[0] - 14} areas={[box]}/>}</Work>
      {f >= at[0] && <Shot box={{x: mix(from.x, to.x), y: mix(from.y, to.y), w: mix(from.w, to.w), h: mix(from.h, to.h)}} picture={picture} radius={10 * k * (1 - t)}/>}
    </>;
  };
  return {Work, Insert, Split, Grow};
}

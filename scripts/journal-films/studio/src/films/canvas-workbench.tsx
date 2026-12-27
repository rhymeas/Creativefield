import React from "react";
import {AbsoluteFill, useCurrentFrame} from "remotion";
import type {Rect} from "../camera";
import {area, contain} from "../pane";
import {type Picture, Shot, whole, Full, scenes} from "../scene";
import {Stage, type FilmProps, type Take} from "../parts";
import {C, type FrameName} from "../theme";
import data from "../takes/canvas-workbench.json";
import boardData from "../takes/canvas-workbench-board.json";

const take = data as unknown as Take, m = take.marks, boardTake = boardData as unknown as Take;

// A studio ground is the same in all four pictures of the bag but the jetty, so they sit in the frame without an edge.
const studio = (img: string, size: number): Picture => ({img, w: size, h: size, ground: "#d5d5d1"});
const PACK = studio("src/wb-pack.png", 2112), RUST = studio("src/wb-rust.png", 1024), SIDE = studio("src/wb-side.png", 2048);
const JETTY: Picture = {img: "src/wb-jetty.png", w: 1024, h: 1024};
// Film frame to recording frame: the finished board first, then the hands keep their pace and the wait is cut.
const time: [number, number][] = [[0, m.all.f + 1], [44, m.all.f + 1], [45, 44], [60, 59], [74, 159], [86, 188], [89, 192], [90, 196], [141, 249], [142, 287], [160, 321], [185, 384], [215, 443], [240, 502], [248, 510], [249, m.all.f + 1]];
const {Work, Split, Grow} = scenes("canvas-workbench", take, time);
// The tall frame shows the same board with its cards close together (the second take), so the pictures stay large.
const tall = scenes("canvas-workbench-board", boardTake, [[0, 10], [1, 10]]);
// Rectangles of the recorded window (CSS px).
const board = {x: 415, y: 147, w: 1095, h: 660}, tallBoard = {x: 90, y: 222, w: 1100, h: 1112};
const near = {x: 434, y: 292, w: 420, h: 402}, menu = {x: 832, y: 454, w: 274, h: 258}, block = {x: 815, y: 449, w: 278, h: 325};

/** The first picture and the three ideas, two by two. */
const Grid: React.FC<{frame: FrameName}> = ({frame}) => {
  const {w, h} = area(frame), gap = 14, cw = (w - 3 * gap) / 2, ch = (h - 3 * gap) / 2;
  return <AbsoluteFill style={{background: C.page}}>
    {[PACK, RUST, SIDE, JETTY].map((picture, i) => <Shot key={picture.img} box={contain(picture, {x: gap + (i % 2) * (cw + gap), y: gap + Math.floor(i / 2) * (ch + gap), w: cw, h: ch})} picture={picture} radius={14}/>)}
  </AbsoluteFill>;
};

const Scenes: React.FC<{frame: FrameName}> = ({frame}) => {
  const f = useCurrentFrame();
  const phone = frame === "phone";
  if (f < 45 || f >= 472) return phone ? <tall.Work frame={frame} room={whole(frame)} look={tallBoard}/> : <Work frame={frame} room={whole(frame)} look={board}/>;
  if (f < 90) return <Work frame={frame} room={whole(frame)} look={near}/>;
  if (f < 142) return <Split frame={frame} picture={PACK} look={menu}/>;
  if (f < 249) return <Split frame={frame} picture={PACK} look={block}/>;
  if (f < 300) return phone ? <tall.Grow frame={frame} look={tallBoard} box={boardTake.marks.picture3.box!} picture={SIDE} at={[268, 296]}/>
    : <Grow frame={frame} look={board} box={m.picture3.box!} picture={SIDE} at={[268, 296]}/>;
  if (f < 362) return <Full frame={frame} picture={SIDE}/>;
  return <Grid frame={frame}/>;
};

export const frames = 540;
/** The step loops of the article and the picture in the list, cut from the same film. */
export const steps: [number, number][] = [[45, 142], [142, 248], [249, 340]];
export const thumb = 330;
export const Film: React.FC<FilmProps> = ({frame}) => <Stage frame={frame} win={take} shots={[{at: 0, look: {x: 0, y: 0, w: take.w, h: take.h}}]} logoAt={495} lines={[
  {at: 0, text: "One bag, three ideas, one board."},
  {at: 48, text: "Pick the bag and press the plus."},
  {at: 146, text: "Ask New view for the left side."},
  {at: 266, text: "The new side joins the board."},
  {at: 365, text: "Every idea stays beside the first."},
]}>
  <Scenes frame={frame}/>
</Stage>;

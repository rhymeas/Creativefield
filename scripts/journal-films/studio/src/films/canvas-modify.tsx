import React from "react";
import {useCurrentFrame} from "remotion";
import type {Rect} from "../camera";
import {type Picture, whole, Full, Row, scenes} from "../scene";
import {Stage, type FilmProps, type Take} from "../parts";
import {type FrameName} from "../theme";
import data from "../takes/canvas-modify.json";

const take = data as unknown as Take, m = take.marks;

const BRASS: Picture = {img: "src/cm-lamp-brass.png", w: 1024, h: 1024}, BLACK: Picture = {img: "src/cm-lamp-black.png", w: 1024, h: 1024};
// Film frame to recording frame: the hands keep their pace, the wait for the run is cut.
const time: [number, number][] = [[44, 80], [45, 80], [69, 122], [70, 128], [90, 158], [104, 161], [105, 200], [126, 221], [140, 234], [210, 344], [230, 366], [248, 392], [256, 400], [257, m.done.f]];
const {Work, Split, Grow} = scenes("canvas-modify", take, time);
// Rectangles of the recorded window (CSS px).
const near = {x: 170, y: 200, w: 480, h: 475};
const menu = {x: 604, y: 340, w: 290, h: 262}, block = {x: 612, y: 424, w: 268, h: 292}, board = {x: 612, y: 392, w: 624, h: 324};

const Scenes: React.FC<{frame: FrameName}> = ({frame}) => {
  const f = useCurrentFrame();
  if (f < 45) return <Full frame={frame} picture={BLACK}/>;
  if (f < 70) return <Work frame={frame} room={whole(frame)} look={near}/>;
  if (f < 105) return <Split frame={frame} picture={BRASS} look={menu}/>;
  if (f < 257) return <Split frame={frame} picture={BRASS} look={block}/>;
  if (f < 300) return <Grow frame={frame} look={board} box={m.picture1.box!} picture={BLACK} at={[270, 298]}/>;
  if (f < 370) return <Full frame={frame} picture={BLACK}/>;
  if (f < 465) return <Row frame={frame} pictures={[BRASS, BLACK]} stack/>;
  return <Full frame={frame} picture={BLACK}/>;
};

export const frames = 540;
/** The step loops of the article and the picture in the list, cut from the same film. */
export const steps: [number, number][] = [[45, 105], [110, 232], [240, 330]];
export const thumb = 330;
export const compare = {before: "src/cm-lamp-brass.png", after: "src/cm-lamp-black.png"};
export const Film: React.FC<FilmProps> = ({frame}) => <Stage frame={frame} win={take} shots={[{at: 0, look: {x: 0, y: 0, w: take.w, h: take.h}}]} logoAt={495} lines={[
  {at: 0, text: "Only the shade turned black."},
  {at: 48, text: "Press the plus and choose Modify."},
  {at: 110, text: "Say what changes and what stays."},
  {at: 268, text: "Only the shade is new."},
  {at: 372, text: "Before and after, side by side."},
]}>
  <Scenes frame={frame}/>
</Stage>;

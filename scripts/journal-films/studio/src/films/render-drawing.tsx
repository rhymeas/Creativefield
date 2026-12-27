import React from "react";
import {useCurrentFrame} from "remotion";
import type {Rect} from "../camera";
import {type Picture, whole, Full, Row, scenes} from "../scene";
import {Card, Hide, Stage, type FilmProps, type Take} from "../parts";
import {type FrameName} from "../theme";
import data from "../takes/render-drawing.json";

const take = data as unknown as Take, m = take.marks;

const DRAWING: Picture = {img: "src/rd-drawing.png", w: 1024, h: 1008, ground: "#ffffff"}, RENDER: Picture = {img: "src/rd-render.png", w: 1024, h: 1008, ground: "#ffffff"};
// Film frame to recording frame: the hands keep their pace, the wait for the run is cut.
const time: [number, number][] = [[44, 70], [45, 70], [69, 122], [70, 130], [104, 176], [105, 225], [126, 250], [140, 264], [215, 470], [235, 493], [250, 520], [256, 524], [257, m.done.f]];
// Rectangles of the recorded window (CSS px).
const near = {x: 160, y: 105, w: 500, h: 530}, above = {x: 80, y: 88, w: 800, h: 48};
// The top toolbar casts its shadow on the white drawing: a white patch takes it off.
const corner = {x: 516, y: 138, w: 83, h: 40}, stub = {x: 601, y: 134, w: 90, h: 28};
const menu = {x: 619, y: 376, w: 278, h: 256}, block = {x: 605, y: 325, w: 280, h: 332}, board = {x: 606, y: 314, w: 632, h: 352};
const {Work, Split, Grow} = scenes("render-drawing", take, time);

const Scenes: React.FC<{frame: FrameName}> = ({frame}) => {
  const f = useCurrentFrame();
  if (f < 45) return <Full frame={frame} picture={RENDER}/>;
  if (f < 70) return <Work frame={frame} room={whole(frame)} look={near}><Hide from={-20} areas={[above, stub]}/><Card box={corner} radius={0} looks={[{at: 0, img: "src/white.png"}]}/></Work>;
  if (f < 105) return <Split frame={frame} picture={DRAWING} look={menu}/>;
  if (f < 257) return <Split frame={frame} picture={DRAWING} look={block}/>;
  if (f < 300) return <Grow frame={frame} look={board} box={m.picture1.box!} picture={RENDER} at={[270, 298]}/>;
  if (f < 370) return <Full frame={frame} picture={RENDER}/>;
  if (f < 465) return <Row frame={frame} pictures={[DRAWING, RENDER]} stack/>;
  return <Full frame={frame} picture={RENDER}/>;
};

export const frames = 540;
/** The step loops of the article and the picture in the list, cut from the same film. */
export const steps: [number, number][] = [[45, 105], [110, 232], [240, 330]];
export const thumb = 330;
export const compare = {before: "src/rd-drawing.png", after: "src/rd-render.png"};
export const Film: React.FC<FilmProps> = ({frame}) => <Stage frame={frame} win={take} shots={[{at: 0, look: {x: 0, y: 0, w: take.w, h: take.h}}]} logoAt={495} lines={[
  {at: 0, text: "A line drawing became this radio."},
  {at: 48, text: "Press plus, then Render drawing."},
  {at: 110, text: "Name the materials and colours."},
  {at: 268, text: "The lines stay. The radio appears."},
  {at: 372, text: "Drawing and render, side by side."},
]}>
  <Scenes frame={frame}/>
</Stage>;

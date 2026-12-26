import React from "react";
import type {Rect, Shot} from "../camera";
import {App, Backdrop, Card, Hide, Stage, type FilmProps, type Take} from "../parts";
import data from "../takes/material-swap.json";

const take = data as unknown as Take, m = take.marks;
const chair = m.chair.box!, before: Rect = {x: 97.5, y: 231, w: 605.5, h: 403.7}, after: Rect = {...before, x: 736};
const inside = (box: Rect, x: number, y: number, w: number, h: number): Rect => ({x: box.x + box.w * x, y: box.y + box.h * y, w: box.w * w, h: box.h * h});
const swap = (name: string) => `swaps/armchair-${name}.jpg`;

// Film frame to recording frame: the hands keep their pace, the wait for the result is cut. `landed` is the frame the
// result replaces the dark card.
const landed = 2458, [grab, , pick, , go] = take.events.map(e => e.f);
const time: [number, number][] = [[0, 0], [84, 2], [114, grab - 8], [122, grab], [168, m.lit.f], [204, m.dropped.f], [218, m.whole.f], [240, pick], [262, m.apply.f], [282, go],
  [290, m.started.f], [312, m.started.f + 31], [350, m.started.f + 90], [351, landed - 14], [381, landed + 16], [640, take.frames - 1]];
const shots: Shot[] = [
  {at: 0, look: inside(chair, 0.03, 0.03, 0.94, 0.95), phone: inside(chair, 0.13, 0.06, 0.74, 0.9)},
  {at: 104, move: 42, look: {x: 270, y: 205, w: 900, h: 590}, phone: {x: 356, y: 76, w: 676, h: 726}},
  {at: 236, move: 34, look: inside(chair, 0.1, 0.2, 0.86, 0.6), phone: inside(chair, 0.16, 0.12, 0.72, 0.8)},
  {at: 318, move: 38, look: {x: 78, y: 178, w: 1284, h: 510}, phone: {...after, x: after.x - 10, w: after.w + 20}},
  {at: 446, move: 50, look: inside(after, 0.295, 0.475, 0.34, 0.26), phone: inside(after, 0.39, 0.475, 0.255, 0.4)},
  {at: 520, move: 74, look: inside(after, 0.31, 0.48, 0.32, 0.245), phone: inside(after, 0.4, 0.48, 0.235, 0.37)},
  {at: 566, move: 46, look: inside(after, 0.03, 0.03, 0.94, 0.95), phone: inside(after, 0.13, 0.06, 0.74, 0.9)},
];

export const frames = 612;
/** The step loops of the article and the picture in the list, cut from the same film. */
export const steps: [number, number][] = [[92, 212], [212, 344], [336, 516]];
export const thumb = 600;
export const compare = {before: "img/armchair.png", after: "swaps/armchair-result.png"};
export const Film: React.FC<FilmProps> = ({frame}) => <Stage frame={frame} win={take} shots={shots} logoAt={560} lines={[
  {at: 0, text: "One chair. Any fabric."},
  {at: 86, text: "Drag a sample onto the seat."},
  {at: 210, text: "Whole takes the entire cushion."},
  {at: 300, text: "The rest of the chair stays."},
  {at: 408, text: "The ribs follow the curve."},
]}>
  <App name="material-swap" take={take} time={time} pointer={[88, 312]} carry={{img: "img/mat-corduroy.png", from: grab, to: m.dropped.f}}/>
  <Hide from={80} areas={[{x: 0, y: 0, w: 1440, h: 180}]}/>
  <Hide from={288} areas={[{x: 0, y: 690, w: 1440, h: 120}]}/>
  <Backdrop color="#fdfdfd" show={[[0, 1], [68, 1], [84, 0], [420, 0], [436, 1]]}/>
  <Card box={chair} to={96} looks={[{at: 0, img: "img/armchair.png"}, {at: 14, img: swap("denim")}, {at: 30, img: swap("velvet")}, {at: 46, img: swap("boucle")}, {at: 64, img: "img/armchair.png"}]}/>
  <Card box={after} from={384} looks={[{at: 0, img: "swaps/armchair-result.png"}]}/>
</Stage>;

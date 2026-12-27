import React from "react";
import {useCurrentFrame} from "remotion";
import type {Rect, Shot} from "../camera";
import {type Picture, Full, Row} from "../scene";
import {App, Card, Hide, Stage, type FilmProps, type Take} from "../parts";
import {type FrameName} from "../theme";
import data from "../takes/material-swap.json";

const take = data as unknown as Take, m = take.marks;
const LAMP: Picture = {img: "src/ms-lamp.png", w: 1024, h: 1024}, VELVET: Picture = {img: "src/ms-result.png", w: 1024, h: 1024};
const result = m.picture1.box!;
const inside = (x: number, y: number, w: number, h: number): Rect => ({x: result.x + result.w * x, y: result.y + result.h * y, w: result.w * w, h: result.h * h});

// Film frame to recording frame: the hands keep their pace, the wait for the run is cut.
const [grab, drop, go] = take.events.map(e => e.f);
const time: [number, number][] = [[45, grab - 21], [66, grab], [75, grab + 7], [116, m.lit.f], [150, drop - 8], [158, drop], [178, m.part.f], [212, m.part.f + 22], [232, m.apply.f], [247, go + 1],
  [270, go + 30], [271, 346], [300, 360], [440, take.frames - 1]];
const start: Rect = {x: 70, y: 160, w: 1020, h: 620}, close: Rect = {x: 100, y: 190, w: 640, h: 320}, both: Rect = {x: 130, y: 145, w: 1180, h: 580};
const shots: Shot[] = [
  {at: 0, look: start, phone: {x: 80, y: 165, w: 580, h: 630}},
  // Closer while the sample is over the shade: the highlight and the two choices have to be read on a phone.
  {at: 132, move: 30, look: close, phone: {x: 148, y: 185, w: 424, h: 455}},
  {at: 268, move: 24, look: both, phone: inside(0, 0, 1, 1)},
  {at: 346, move: 46, look: inside(0, 0.09, 1, 0.49), phone: inside(0.14, 0.08, 0.6, 0.62)},
];

const Scenes: React.FC<{frame: FrameName}> = ({frame}) => {
  const f = useCurrentFrame();
  if (f < 45) return <Full frame={frame} picture={VELVET}/>;
  if (f >= 440) return <Row frame={frame} pictures={[LAMP, VELVET]} stack/>;
  return null;
};

export const frames = 552;
/** The step loops of the article and the picture in the list, cut from the same film. */
export const steps: [number, number][] = [[48, 170], [156, 262], [350, 438]];
export const thumb = 10;
export const compare = {before: "src/ms-lamp.png", after: "src/ms-result.png"};
export const Film: React.FC<FilmProps> = ({frame}) => {
  const f = useCurrentFrame();
  return <Stage frame={frame} win={take} shots={shots} logoAt={498} lines={[
    {at: 0, text: "A brass lamp with a velvet shade."},
    {at: 48, text: "Drag a sample onto the shade."},
    {at: 110, text: "The part under it lights up."},
    {at: 184, text: "Choose Part, then press Apply."},
    {at: 304, text: "Only the shade turned velvet."},
    {at: 444, text: "Before and after, side by side."},
  ]}>
    {f >= 45 && f < 440 && <>
      <App name="material-swap" take={take} time={time} pointer={[45, 255]} carry={{img: "img/mat-velvet.png", from: grab, to: drop}}/>
      {/* The toolbar and the board name would be cut in half by the tall and the step frames. */}
      <Hide from={-20} areas={[{x: 0, y: 0, w: 1440, h: 150}]}/>
      {/* The tray would be cut in half once the camera shows both pictures. */}
      <Hide from={256} areas={[{x: 0, y: 700, w: 1440, h: 110}]}/>
      <Card box={result} from={302} looks={[{at: 0, img: "src/ms-result.png"}]}/>
    </>}
    <Scenes frame={frame}/>
  </Stage>;
};

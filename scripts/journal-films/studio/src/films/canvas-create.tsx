import React from "react";
import {useCurrentFrame} from "remotion";
import type {Rect} from "../camera";
import {area} from "../pane";
import {type Picture, whole, Full, scenes} from "../scene";
import {Stage, type FilmProps, type Take} from "../parts";
import {type FrameName} from "../theme";
import data from "../takes/canvas-create.json";

const take = data as unknown as Take, m = take.marks;

const TEAPOT: Picture = {img: "src/cc-teapot.png", w: 2560, h: 1728};
// Film frame to recording frame: the hands keep their pace, the wait for the run is cut.
const time: [number, number][] = [[45, 44], [50, 60], [111, 102], [115, 106], [116, 156], [135, 164], [147, 176], [215, 308], [244, 346], [262, 355], [276, 370], [318, 412], [339, 430], [340, 455], [355, 469], [385, 519], [392, 526], [393, m.done.f]];
const {Work, Insert, Grow} = scenes("canvas-create", take, time);
// Rectangles of the recorded window (CSS px).
const block = {x: 554, y: 276, w: 260, h: 234}, format = {x: 560, y: 512, w: 256, h: 196}, board = {x: 550, y: 262, w: 624, h: 262};

const Scenes: React.FC<{frame: FrameName}> = ({frame}) => {
  const f = useCurrentFrame();
  if (f < 45) return <Full frame={frame} picture={TEAPOT}/>;
  if (f < 116) return <Insert frame={frame} room={{x: 40, y: 30, w: area(frame).w - 80, h: area(frame).h - 60}} rows={235} open={49}/>;
  if (f >= 270 && f < 340) return <Work frame={frame} room={whole(frame)} look={format}/>;
  if (f < 393) return <Work frame={frame} room={whole(frame)} look={block}/>;
  if (f < 436) return <Grow frame={frame} look={board} box={m.picture0.box!} picture={TEAPOT} at={[405, 434]}/>;
  return <Full frame={frame} picture={TEAPOT}/>;
};

export const frames = 540;
/** The step loops of the article and the picture in the list, cut from the same film. */
export const steps: [number, number][] = [[45, 123], [130, 256], [340, 450]];
export const thumb = 470;
export const Film: React.FC<FilmProps> = ({frame}) => <Stage frame={frame} win={take} shots={[{at: 0, look: {x: 0, y: 0, w: take.w, h: take.h}}]} logoAt={495} lines={[
  {at: 0, text: "This picture began as a sentence."},
  {at: 48, text: "Pick Create from the plus button."},
  {at: 125, text: "Type what you want to see."},
  {at: 272, text: "Choose the shape of the picture."},
  {at: 398, text: "The picture lands on the board."},
]}>
  <Scenes frame={frame}/>
</Stage>;

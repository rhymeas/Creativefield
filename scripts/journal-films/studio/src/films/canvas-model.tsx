// A picture becomes a 3D card with the Make 3D block on a canvas board, then turns slowly in the model viewer.
// One real local run; the two recordings are cut where the wait was.
import React from "react";
import {AbsoluteFill, useCurrentFrame} from "remotion";
import type {Rect, Shot} from "../camera";
import {App, Hide, Stage, type FilmProps, type Take} from "../parts";
import ask from "../takes/canvas-model-start.json";
import made from "../takes/canvas-model.json";

const start = ask as unknown as Take, turn = made as unknown as Take;
const viewer = turn.marks.viewer.box!, NONE: [number, number] = [9000, 9100];
const open: Rect = {x: viewer.x, y: viewer.y, w: viewer.w, h: viewer.h}, openTall: Rect = {x: 450, y: 110, w: 540, h: 580};
const near: Rect = {x: 270, y: 188, w: 900, h: 442}, nearTall: Rect = {x: 475, y: 185, w: 510, h: 450};
const pick: Rect = {x: 200, y: 195, w: 730, h: 590}, button: Rect = {x: 195, y: 205, w: 735, h: 455};
const shots: Shot[] = [
  {at: 0, look: near, phone: nearTall},
  {at: 45, move: 1, look: pick},
  // Closer for the button that starts the run.
  {at: 205, move: 34, look: button},
  {at: 235, move: 1, look: {x: 325, y: 325, w: 640, h: 370}, phone: {x: 560, y: 320, w: 440, h: 380}},
  {at: 286, move: 1, look: open, phone: openTall},
  {at: 440, move: 60, look: near, phone: nearTall},
  {at: 525, move: 45, look: open, phone: openTall},
];

export const frames = 600;
export const steps: [number, number][] = [[46, 180], [180, 284], [300, 480]];
export const thumb = 10;
export const Film: React.FC<FilmProps> = ({frame}) => {
  const f = useCurrentFrame();
  return <AbsoluteFill>
    <Stage frame={frame} win={turn} shots={shots} logoAt={552} lines={[
      {at: 0, text: "A picture turned into a model."},
      {at: 45, text: "Pick a picture, add Make 3D."},
      {at: 190, text: "Press Make 3D. A card lands."},
      {at: 292, text: "Double-click, then drag to turn."},
      {at: 440, text: "Or let it spin on its own."},
    ]}>
      {f < 45 && <App name="canvas-model" take={turn} time={[[0, 560], [45, 610]]} pointer={NONE}/>}
      {f >= 45 && f < 235 && <>
        <App name="canvas-model-start" take={start} time={[[45, 10], [235, start.frames - 1]]} pointer={[0, 9000]}/>
        {/* The toolbar, the board name and the tray would be cut in half by the frame. */}
        <Hide from={-20} areas={[{x: 0, y: 0, w: 1440, h: 204}, {x: 0, y: 700, w: 648, h: 110}]}/>
        <Hide from={-20} to={130} areas={[{x: 648, y: 700, w: 140, h: 110}]}/>
        <Hide from={170} areas={[{x: 648, y: 700, w: 140, h: 110}]}/>
      </>}
      {f >= 235 && f < 286 && <>
        <App name="canvas-model" take={turn} time={[[235, 2], [286, 72]]} pointer={NONE}/>
        <Hide from={-20} areas={[{x: 0, y: 0, w: 1440, h: 204}, {x: 0, y: 700, w: 790, h: 110}]}/>
      </>}
      {f >= 286 && <App name="canvas-model" take={turn} time={[[286, 262], [300, 285], [430, 464], [440, 510], [540, 650], [599, turn.frames - 1]]} pointer={[292, 440]}/>}
    </Stage>
  </AbsoluteFill>;
};

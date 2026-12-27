import React from "react";
import {AbsoluteFill, Img, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame} from "remotion";
import type {Rect, Shot} from "../camera";
import {App, Card, Clip, Hide, Stage, type FilmProps, type Take} from "../parts";
import {C, clamp} from "../theme";
import data from "../takes/canvas-animate.json";
import pair from "../takes/canvas-animate-board.json";

const take = data as unknown as Take, board = pair as unknown as Take, m = take.marks;
const still = m.still.box!, made = board.marks.clip.box!, first = board.marks.still.box!;
/** The picture with a little room around it; the frame's shape decides how much shows at the sides. */
const room = (box: Rect, side: number): Rect => ({x: box.x + (box.w - side) / 2, y: box.y + (box.h - side) / 2, w: side, h: side});
const picture = "img/canvas-animate-still.png", clip = "src/canvas-animate-clip.mp4";

// Film frame to recording frame: pointer and typing a little brisk, the wait for the run is cut out.
const time: [number, number][] = [[0, 2], [34, 2], [50, 45], [70, 67], [76, 100], [98, 128], [112, 160], [132, 188], [138, 215], [162, 258], [166, 268], [230, 400],
  [238, 410], [254, 437], [266, 468], [278, 497], [286, 520], [300, 547], [308, 580], [320, 608], [328, 630], [342, 662], [368, 735], [389, 800], [390, 2], [481, 2]];
/** The settings are open under the Animate block from OPEN to CLOSE. */
const OPEN = 256, CLOSE = 320;
/** The frame on which the new block is on the canvas: the camera cuts to it, so it is never half in view. */
const PLACED = 135;
/** The block, the settings below it, and both together as tall frames show them. */
const block: Rect = {x: 1018, y: 322, w: 268, h: 268}, settings: Rect = {x: 1018, y: 586, w: 268, h: 268};
const card: Rect = {x: 1005, y: 320, w: 290, h: 270}, tallCard: Rect = {x: 1015, y: 315, w: 270, h: 290};
const shots: Shot[] = [
  {at: 0, look: room(still, 440), phone: room(still, 430)},
  // Choose the picture, then Insert.
  {at: 74, move: 34, look: {x: 420, y: 95, w: 600, h: 590}, phone: {x: 490, y: 95, w: 460, h: 590}},
  // Both crops begin and end between two rows of the menu.
  {at: 112, move: 24, look: {x: 420, y: 400, w: 320, h: 250}, phone: {x: 420, y: 315, w: 320, h: 337}},
  // The block: words, length, Animate. Tall frames step back to hold the block and its settings.
  {at: PLACED, move: 1, look: card, phone: tallCard},
  {at: OPEN, move: 1, look: card, phone: {x: 1018, y: 318, w: 268, h: 534}},
  {at: CLOSE, move: 1, look: card, phone: tallCard},
  // The same picture, alive; a slow push.
  {at: 390, move: 1, look: room(still, 440), phone: room(still, 430)},
  {at: 481, move: 91, look: room(still, 404), phone: room(still, 404)},
  // The board again: from the clip card out to still and clip.
  {at: 482, move: 1, look: room(made, 404 * made.w / still.w), phone: room(made, 404 * made.w / still.w)},
  {at: 530, move: 46, look: {x: 335, y: 150, w: 770, h: 390}},
];

export const frames = 600;
/** The step loops of the article and the picture in the list, cut from the same film. */
export const steps: [number, number][] = [[76, 158], [162, 232], [390, 481]];
export const thumb = 440;

const recorded = <App name="canvas-animate" take={take} time={time} pointer={[40, 374]}/>;

/** Wide frames have no room to hold block and settings one above the other: the two stand side by side, large. */
const SideBySide: React.FC = () => <AbsoluteFill style={{background: C.page}}>
  {[block, settings].map((look, i) => <div key={i} style={{position: "absolute", left: i * 960 + 10, top: 0, width: 940, height: 940, overflow: "hidden"}}>
    {/* The stage centres the rectangle in the wide picture; this slides that middle square to the left edge. */}
    <div style={{position: "absolute", left: -490, top: 0, width: 1920, height: 1080}}><Stage frame="wide" win={take} shots={[{at: 0, look}]} lines={[]}>{recorded}</Stage></div>
  </div>)}
</AbsoluteFill>;

/** Tall frames compare the two full width, one above the other, instead of two small cards. */
const Stacked: React.FC = () => {
  const f = useCurrentFrame();
  const fill: React.CSSProperties = {width: "100%", height: "100%", objectFit: "cover", display: "block"};
  return <AbsoluteFill style={{bottom: "auto", height: 1160, background: C.page, opacity: interpolate(f, [494, 508], [0, 1], clamp)}}>
    <div style={{position: "absolute", left: 0, top: 0, width: 1080, height: 574}}><Img src={staticFile(picture)} style={fill}/></div>
    <div style={{position: "absolute", left: 0, top: 586, width: 1080, height: 574}}>
      <Sequence from={482} layout="none"><OffthreadVideo src={staticFile(clip)} playbackRate={0.76} muted style={fill}/></Sequence>
    </div>
  </AbsoluteFill>;
};

export const Film: React.FC<FilmProps> = ({frame}) => {
  const f = useCurrentFrame(), paired = f >= 482, open = f >= OPEN && f < CLOSE;
  return <Stage frame={frame} win={take} shots={shots} logoAt={545} lines={[
    {at: 0, text: "A still of a lighthouse."},
    {at: 70, text: "Add an Animate block."},
    {at: 166, text: "Say what should move."},
    {at: 242, text: "Set 3 seconds, then press Animate."},
    {at: 392, text: "Now the sea and sky move."},
  ]}>
    {paired ? <>
      <App name="canvas-animate-board" take={board} time={[[482, 0], [599, 60]]} pointer={[1e5, 2e5]}/>
      <Hide from={468} areas={[{x: 0, y: 0, w: 1440, h: 156}, {x: 0, y: 797, w: 1440, h: 103}]}/>
      <Hide from={468} to={518} areas={[{x: 0, y: 0, w: 722, h: 560}]}/>
      <Card box={first} from={504} looks={[{at: 0, img: picture}]}/>
      <Clip box={made} video={clip} from={482} to={600} rate={0.76} fade={0}/>
      {frame === "phone" && <Stacked/>}
    </> : <>
      {recorded}
      <Hide from={0} to={390} areas={[{x: 0, y: 0, w: 1440, h: 80}, {x: 0, y: 852, w: 1440, h: 48}]}/>
      {f >= PLACED && f < 390 && <Hide from={0} areas={[{x: 0, y: 0, w: 966, h: 900}, {x: 1360, y: 780, w: 80, h: 80}, {x: 1288, y: 180, w: 152, h: 560}]}/>}
      {frame === "phone" && open && <Hide from={0} areas={[{x: 0, y: 0, w: 1014, h: 900}, {x: 1288, y: 0, w: 152, h: 900}]}/>}
      <Card box={still} to={40} looks={[{at: 0, img: picture}]}/>
      <Card box={still} from={384} looks={[{at: 0, img: picture}]}/>
      <Clip box={still} video={clip} from={390} to={482} fade={0}/>
      {frame === "wide" && open && <SideBySide/>}
    </>}
  </Stage>;
};

import React from "react";
import {AbsoluteFill, Img, staticFile, useCurrentFrame} from "remotion";
import {fit, type Rect} from "../camera";
import {App, Hide, Stage, type FilmProps, type Take} from "../parts";
import {C, FRAMES, type FrameName} from "../theme";
import data from "../takes/canvas-variations.json";

const take = data as unknown as Take, m = take.marks;

// Film frame to recording frame: the hands keep their pace, the two waits for the runs are cut.
const [, , item, go1, facts, form, go2] = take.events.filter(e => e.e === "down").map(e => e.f);
const time: [number, number][] = [[45, 164], [72, item], [76, item + 8], [106, m.go1.f], [126, go1], [134, go1 + 8], [164, 350],
  [240, 440], [258, facts], [270, facts + 10], [294, form], [314, m.direction.f], [330, 600], [346, go2], [352, go2 + 7], [356, 640], [384, 690]];

const LAMP = "src/lamp.png", COLOURS = ["src/var-c1.png", "src/var-c2.png"], SHAPES = ["src/var-f1.png", "src/var-f2.png"];

// Rectangles of the recorded window (CSS px).
const menu = {wide: {x: 716, y: 566, w: 226, h: 217}, phone: {x: 716, y: 603, w: 216, h: 108}, step: {x: 716, y: 566, w: 226, h: 217}};
const card = {x: 690, y: 461, w: 274, h: 220}, settings = {x: 716, y: 687, w: 222, h: 213};
// The tall frame reads the rows that change at twice the size.
const settingsTall = {x: 703, y: 690, w: 248, h: 124};
const rows = [{x: 972, y: 402, w: 692, h: 340}, {x: 972, y: 754, w: 692, h: 340}];

/** A part of the recorded window in a box of its own: the film's two crops of one take. */
const Pane: React.FC<{frame: FrameName; box: Rect; look: Rect; children?: React.ReactNode}> = ({frame, box, look, children}) => {
  const {w, h, band} = FRAMES[frame], crop = fit(look, w / (h - band), take), s = w / crop.w, k = Math.min(box.w / (look.w * s), box.h / (look.h * s));
  return <div style={{position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, overflow: "hidden", background: C.page}}>
    <div style={{position: "absolute", width: w, height: h, left: box.w / 2 - (look.x + look.w / 2 - crop.x) * s * k, top: box.h / 2 - (look.y + look.h / 2 - crop.y) * s * k, transform: `scale(${k})`, transformOrigin: "0 0"}}>
      <Stage frame={frame} win={take} shots={[{at: 0, look, phone: look}]} lines={[]}>
        <App name="canvas-variations" take={take} time={time} pointer={[-20, 100000]}/>
        {children}
      </Stage>
    </div>
  </div>;
};

/** The lamp stays whole on one side (on top in the tall frame) while the hand works on the other. */
const Split: React.FC<{frame: FrameName; look: Rect}> = ({frame, look}) => {
  const {w, h, band} = FRAMES[frame], H = h - band, tall = w / H < 1.2;
  const size = frame === "wide" ? 940 : tall ? 620 : 640;
  const still: React.CSSProperties = {position: "absolute", width: size, height: size, left: tall ? (w - size) / 2 : 0, top: tall ? 0 : (H - size) / 2};
  const work = tall ? {x: 0, y: size, w, h: H - size} : {x: size, y: 0, w: w - size, h: H};
  return <>
    <Img src={staticFile(LAMP)} style={still}/>
    <Pane frame={frame} box={work} look={look}>
      <Hide from={-20} areas={[{x: 0, y: 0, w: 684, h: 1200}, {x: 964, y: 0, w: 956, h: 1200}, {x: 780, y: 388, w: 90, h: 58}]}/>
    </Pane>
  </>;
};

/** Finished pictures as large as the frame holds them, in as many columns as given. */
const Grid: React.FC<{frame: FrameName; images: string[]; columns: number}> = ({frame, images, columns}) => {
  const {w, h, band} = FRAMES[frame], H = h - band, gap = 12, lines = Math.ceil(images.length / columns);
  const size = Math.min((w - (columns + 1) * gap) / columns, (H - (lines + 1) * gap) / lines);
  const left = (w - columns * size - (columns - 1) * gap) / 2, top = (H - lines * size - (lines - 1) * gap) / 2;
  return <AbsoluteFill style={{background: C.page}}>
    {images.map((img, i) => <Img key={img} src={staticFile(img)} style={{position: "absolute", width: size, height: size, borderRadius: 16,
      left: left + (i % columns) * (size + gap), top: top + Math.floor(i / columns) * (size + gap)}}/>)}
  </AbsoluteFill>;
};

const Scenes: React.FC<{frame: FrameName}> = ({frame}) => {
  const f = useCurrentFrame(), {w, h, band} = FRAMES[frame], full = {x: 0, y: 0, w, h: h - band};
  const kind = frame === "wide" ? "wide" : frame === "phone" ? "phone" : "step", two = frame === "phone" ? 1 : 2;
  // The app at work: the two empty cards of one row, nothing of the block or the other row.
  // The tall frame holds one of them large instead.
  const waiting = (row: number) => <Pane frame={frame} box={full} look={frame === "phone" ? {...rows[row], w: 338} : rows[row]}>
    <Hide from={-20} areas={[{x: 0, y: 0, w: 970, h: 1200}, row ? {x: 970, y: 0, w: 950, h: 748} : {x: 970, y: 746, w: 950, h: 454}]}/>
  </Pane>;
  if (f < 45) return <Grid frame={frame} images={[LAMP]} columns={1}/>;
  if (f < 76) return <Split frame={frame} look={menu[kind]}/>;
  if (f < 134) return <Split frame={frame} look={card}/>;
  if (f < 166) return waiting(0);
  if (f < 240) return <Grid frame={frame} images={COLOURS} columns={two}/>;
  if (f < 268) return <Split frame={frame} look={card}/>;
  if (f < 328) return <Split frame={frame} look={frame === "phone" ? settingsTall : settings}/>;
  if (f < 354) return <Split frame={frame} look={card}/>;
  if (f < 384) return waiting(1);
  if (f < 462) return <Grid frame={frame} images={SHAPES} columns={two}/>;
  if (f < 540) return <Grid frame={frame} images={[...COLOURS, ...SHAPES]} columns={frame === "wide" ? 4 : 2}/>;
  return <Grid frame={frame} images={[SHAPES[1]]} columns={1}/>;
};

export const frames = 630;
/** The step loops of the article and the picture in the list, cut from the same film. */
export const steps: [number, number][] = [[45, 108], [108, 232], [258, 453]];
export const thumb = 600;
export const compare = {before: "src/lamp.png", after: "src/var-c1.png"};
export const Film: React.FC<FilmProps> = ({frame}) => <Stage frame={frame} win={take} shots={[{at: 0, look: {x: 0, y: 0, w: take.w, h: take.h}}]} logoAt={585} lines={[
  {at: 0, text: "One lamp in brass."},
  {at: 48, text: "Add the Variate block to it."},
  {at: 138, text: "First, only the colours change."},
  {at: 244, text: "Switch to Form in the settings."},
  {at: 386, text: "New shapes, the same brass."},
]}>
  <Scenes frame={frame}/>
</Stage>;

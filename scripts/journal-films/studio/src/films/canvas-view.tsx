import React from "react";
import {AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame} from "remotion";
import {fit, type Rect} from "../camera";
import {App, Card, Hide, Stage, type FilmProps, type Take} from "../parts";
import {C, FRAMES, MOVE, clamp, type FrameName} from "../theme";
import data from "../takes/canvas-view.json";

const take = data as unknown as Take, m = take.marks;
const back = m.picture0.box!, side = m.picture1.box!;

// Film frame to recording frame: the hands keep their pace, the two waits for the runs are cut.
const [, , item, one, select1, option1, go1, select2, option2, go2] = take.events.filter(e => e.e === "down").map(e => e.f);
const time: [number, number][] = [[45, 140], [74, item], [78, item + 8], [100, one], [128, select1], [150, option1], [172, go1], [180, go1 + 7], [184, 522], [210, 546], [216, m.result1.f + 2], [262, m.result1.f + 2],
  [330, 600], [346, select2], [370, option2], [394, go2], [400, go2 + 6], [404, 830], [428, 856], [434, m.result2.f + 30]];

// The pictures, each on its own white ground.
const SHOE = {img: "src/sneaker.png", ground: "#fbfafc"}, BACK = {img: "src/view-back.png", ground: "#fdfefd"}, SIDE = {img: "src/view-left.png", ground: "#fcfcfd"};
type Picture = typeof SHOE;

// Rectangles of the recorded window (CSS px).
const menu = {wide: {x: 795, y: 458, w: 248, h: 288}, phone: {x: 798, y: 458, w: 235, h: 144}, step: {x: 795, y: 458, w: 248, h: 288}};
const card = {x: 768, y: 448, w: 274, h: 322};
const first = {x: 1040, y: 490, w: 362, h: 258}, second = {x: 1392, y: 490, w: 362, h: 258};

/** A part of the recorded window in a box of its own: the film's two crops of one take. */
const Pane: React.FC<{frame: FrameName; box: Rect; look: Rect; children: React.ReactNode}> = ({frame, box, look, children}) => {
  const {w, h, band} = FRAMES[frame], crop = fit(look, w / (h - band), take), s = w / crop.w, k = Math.min(box.w / (look.w * s), box.h / (look.h * s));
  return <div style={{position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, overflow: "hidden", background: C.page}}>
    <div style={{position: "absolute", width: w, height: h, left: box.w / 2 - (look.x + look.w / 2 - crop.x) * s * k, top: box.h / 2 - (look.y + look.h / 2 - crop.y) * s * k, transform: `scale(${k})`, transformOrigin: "0 0"}}>
      <Stage frame={frame} win={take} shots={[{at: 0, look, phone: look}]} lines={[]}>{children}</Stage>
    </div>
  </div>;
};

// The studio ground of a photo is never one white: its edges fade into the ground around it, so no frame line shows.
const FADE = "linear-gradient(90deg, transparent, #000 7%, #000 93%, transparent), linear-gradient(transparent, #000 7%, #000 93%, transparent)";
const Still: React.FC<{box: Rect; picture: Picture; zoom?: number; radius?: number; aim?: number}> = ({box, picture, zoom = 1, radius = 0, aim = 50}) => {
  const w = Math.min(box.w, box.h * 1.5), h = w / 1.5;
  return <div style={{position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, overflow: "hidden", borderRadius: radius, background: picture.ground}}>
    <Img src={staticFile(picture.img)} style={{position: "absolute", left: (box.w - w) / 2, top: (box.h - h) / 2, width: w, height: h, transform: `scale(${zoom})`, transformOrigin: `50% ${aim}%`,
      maskImage: FADE, maskComposite: "intersect", WebkitMaskImage: FADE, WebkitMaskComposite: "source-in"}}/>
  </div>;
};

/** The picture stays whole on one side (on top in the tall frame) while the hand works on the other. */
const Split: React.FC<{frame: FrameName; picture: Picture; look: Rect; children?: React.ReactNode}> = ({frame, picture, look, children}) => {
  const {w, h, band} = FRAMES[frame], H = h - band, tall = w / H < 1.2;
  const left = frame === "wide" ? 1100 : 660;
  const still = tall ? {x: 0, y: 0, w, h: 500} : {x: 0, y: 0, w: left, h: H};
  const work = tall ? {x: 0, y: 500, w, h: H - 500} : {x: left, y: 0, w: w - left, h: H};
  return <>
    <Still box={still} picture={picture}/>
    <Pane frame={frame} box={work} look={look}>
      <App name="canvas-view" take={take} time={time} pointer={[-20, 100000]}/>
      {children}
    </Pane>
  </>;
};

/** The run in the app, then the finished card grows until it fills the frame: opaque all the way, no crossfade. */
const Result: React.FC<{frame: FrameName; box: Rect; look: Rect; picture: Picture; grow: [number, number]}> = ({frame, box, look, picture, grow}) => {
  const f = useCurrentFrame(), {w, h, band} = FRAMES[frame], H = h - band, crop = fit(look, w / H, take), s = w / crop.w;
  const t = interpolate(f, grow, [0, 1], {...clamp, easing: MOVE}), mix = (a: number, b: number) => a + (b - a) * t;
  const now = {x: mix((box.x - crop.x) * s, 0), y: mix((box.y - crop.y) * s, 0), w: mix(box.w * s, w), h: mix(box.h * s, H)};
  return <>
    <Pane frame={frame} box={{x: 0, y: 0, w, h: H}} look={look}>
      <App name="canvas-view" take={take} time={time} pointer={[-20, 100000]}/>
      <Hide from={-20} areas={[{x: 0, y: 0, w: box.x - 14, h: 900}]}/>
      <Card box={box} from={grow[0] - 20} looks={[{at: 0, img: picture.img}]}/>
    </Pane>
    {f >= grow[0] && <Still box={now} picture={picture} radius={10 * s * (1 - t)}/>}
  </>;
};

/** Three equal large cards: the photo and the two new views. */
const Three: React.FC<{frame: FrameName}> = ({frame}) => {
  const {w, h, band} = FRAMES[frame], H = h - band, gap = 16, tall = w / H < 1.2;
  const size = tall ? {w: w - 2 * gap, h: (H - 4 * gap) / 3} : {w: (w - 4 * gap) / 3, h: Math.min(H - 2 * gap, 720)};
  return <AbsoluteFill style={{background: C.page}}>
    {([[SHOE, 1.16], [BACK, tall ? 1.1 : 1.5], [SIDE, 1.16]] as [Picture, number][]).map(([picture, zoom], i) => <Still key={picture.img} picture={picture} zoom={zoom} radius={20}
      box={tall ? {x: gap, y: gap + i * (size.h + gap), ...size} : {x: gap + i * (size.w + gap), y: (H - size.h) / 2, ...size}}/>)}
  </AbsoluteFill>;
};

const Scenes: React.FC<{frame: FrameName}> = ({frame}) => {
  const f = useCurrentFrame(), {w, h, band} = FRAMES[frame], full = {x: 0, y: 0, w, h: h - band};
  const kind = frame === "wide" ? "wide" : frame === "phone" ? "phone" : "step";
  // Only the card itself in its crop: no edge of the photo, no half a result.
  const tidy = <Hide from={-20} areas={[{x: 0, y: 0, w: 764, h: 900}, {x: 1046, y: 0, w: 874, h: 900}, {x: 868, y: 396, w: 76, h: 50}]}/>;
  if (f < 45) return <Still box={full} picture={SHOE}/>;
  if (f < 78) return <Split frame={frame} picture={SHOE} look={menu[kind]}/>;
  if (f < 182) return <Split frame={frame} picture={SHOE} look={card}>{tidy}</Split>;
  if (f < 262) return <Result frame={frame} box={back} look={first} picture={BACK} grow={[234, 260]}/>;
  if (f < 330) return <Still box={full} picture={BACK}/>;
  if (f < 404) return <Split frame={frame} picture={BACK} look={card}>{tidy}</Split>;
  if (f < 478) return <Result frame={frame} box={side} look={second} picture={SIDE} grow={[448, 474]}/>;
  if (f < 545) return <Three frame={frame}/>;
  // Close on the heel, which only the new view shows, then the whole back again.
  if (f < 585) return <Still box={full} picture={BACK} aim={46} zoom={interpolate(f, [545, 580], [1.35, 2.1], {...clamp, easing: MOVE})}/>;
  return <Still box={full} picture={BACK}/>;
};

export const frames = 630;
/** The step loops of the article and the picture in the list, cut from the same film. */
export const steps: [number, number][] = [[45, 112], [96, 182], [545, 630]];
export const thumb = 300;
export const Film: React.FC<FilmProps> = ({frame}) => <Stage frame={frame} win={take} shots={[{at: 0, look: {x: 0, y: 0, w: take.w, h: take.h}}]} logoAt={585} lines={[
  {at: 0, text: "One photo of one sneaker."},
  {at: 48, text: "Add New view and pick an angle."},
  {at: 236, text: "Now you see the back."},
  {at: 332, text: "Ask again for the left side."},
  {at: 482, text: "Unseen details are a guess."},
]}>
  <Scenes frame={frame}/>
</Stage>;

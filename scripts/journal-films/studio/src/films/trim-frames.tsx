// Trim is shown as one fixed screen made of separate crops of the same take: the preview large, the timeline under it,
// readout and button beside or below. No camera: the picture never leaves the frame.
import React from "react";
import {Img, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame} from "remotion";
import type {Rect} from "../camera";
import {Stage, type FilmProps, type Take} from "../parts";
import {C, SETTLE, clamp, type FrameName} from "../theme";
import data from "../takes/trim-frames.json";

const take = data as unknown as Take, m = take.marks;
const source = "src/trim-frames-source.mp4", cut = "src/trim-frames-cut.mp4";
/** The handle's frame at every step of both drags, as the take marked it ("in:<step>:<frame>"). */
const steppedTo = (name: "in" | "out") => Object.entries(m).filter(([key]) => key.startsWith(`${name}:`)).map(([key, mark]) => ({f: mark.f, v: Number(key.split(":")[2])})).sort((a, b) => a.f - b.f);
const ins = steppedTo("in"), outs = steppedTo("out");
const at = (list: {f: number; v: number}[], f: number) => [...list].reverse().find(step => step.f <= f)?.v;
/** The source frame under the handle last moved: In shows its own frame, Out the last frame it keeps. */
const under = (t: number) => { const out = at(outs, t); return out === undefined ? at(ins, t) ?? 0 : out - 1; };

// Film frame to recording frame: the drags a little brisk, the wait for the run is cut out.
const time: [number, number][] = [[0, 1], [78, 1], [98, 66], [170, 142], [186, 161], [238, 200], [256, 288], [336, 445], [346, 462], [400, 480], [434, 557], [448, 562], [464, 562], [465, 690], [650, 720]];
const PLAY = 78, DONE = 465, FULL = 506;

/** Where the parts of the take are (CSS px of the recorded window). */
const readout: Rect = {x: 1213, y: 729, w: 184, h: 24}, button: Rect = {x: 46, y: 672, w: 284, h: 56}, card: Rect = {x: 361, y: 714, w: 280, h: 98};
const track = (x: number, w: number): Rect => ({x, y: 756, w, h: 80});
type Box = {x: number; y: number; w: number; h: number};
/** A part's place on screen; its height follows from the crop. */
const place = (x: number, y: number, w: number, crop: Rect): Box => ({x, y, w, h: w * crop.h / crop.w});

/** One crop of the recorded window, with the film's own pointer when the pointer is inside it. */
const Piece: React.FC<{t: number; crop: Rect; to: Box}> = ({t, crop, to}) => {
  const s = to.w / crop.w, [x, y, down] = take.cursor[t], size = Math.min(70, 22 * Math.max(1.6, s * 0.8));
  const last = [...take.events].reverse().find(e => e.e === "down" && e.f <= t), age = last ? t - last.f : 99;
  const inside = x >= crop.x && x <= crop.x + crop.w && y >= crop.y && y <= crop.y + crop.h;
  return <div style={{position: "absolute", left: to.x, top: to.y, width: to.w, height: to.h}}>
    <div style={{position: "absolute", inset: 0, overflow: "hidden", borderRadius: 14}}>
      <Img src={staticFile(`takes/trim-frames/${take.files[t]}.jpg`)} style={{position: "absolute", left: -crop.x * s, top: -crop.y * s, width: take.w * s, height: take.h * s, maxWidth: "none"}}/>
    </div>
    {inside && <div style={{position: "absolute", left: (x - crop.x) * s, top: (y - crop.y) * s}}>
      {age < 16 && <div style={{position: "absolute", left: -size, top: -size, width: size * 2, height: size * 2, borderRadius: "50%", background: C.accent,
        opacity: interpolate(age, [0, 16], [0.45, 0]), transform: `scale(${interpolate(age, [0, 16], [0.3, 1.1], {easing: SETTLE})})`}}/>}
      <svg width={size} height={size * 1.25} viewBox="0 0 24 30" style={{position: "absolute", left: -size * 0.08, top: -size * 0.05, transform: `scale(${down ? 0.88 : 1})`, transformOrigin: "2px 1px", filter: "drop-shadow(0 2px 5px rgba(0,0,0,.45))"}}>
        <path d="M2 1 L2 23 L8 17.5 L12 27 L16 25.3 L12 16 L20 16 Z" fill="#fff" stroke="#111" strokeWidth="1.4" strokeLinejoin="round"/>
      </svg>
    </div>}
  </div>;
};

/** The large preview: the clip playing, the frame under the handle, or the finished cut on repeat. */
const Preview: React.FC<{t: number; to: Box; focus?: string; radius?: number}> = ({t, to, focus = "50% 50%", radius = 16}) => {
  const f = useCurrentFrame();
  const fill: React.CSSProperties = {width: "100%", height: "100%", objectFit: "cover", objectPosition: focus, display: "block"};
  const video = (from: number, src: string) => <Sequence key={from} from={from} durationInFrames={src === cut ? 45 : PLAY} layout="none"><OffthreadVideo src={staticFile(src)} muted style={fill}/></Sequence>;
  return <div style={{position: "absolute", left: to.x, top: to.y, width: to.w, height: to.h, overflow: "hidden", borderRadius: radius}}>
    {f < PLAY ? video(0, source)
      : f < DONE ? <Img src={staticFile(`img/trim-jump/${String(under(t)).padStart(3, "0")}.jpg`)} style={fill}/>
      : [0, 1, 2, 3].map(i => video(DONE + i * 45, cut))}
  </div>;
};

/** Timeline crop for tall frames: close on the handle being dragged, gliding to the other end between the drags. */
const closeUp = (f: number, t: number): Rect => {
  const w = 360, left = 352, right = 1404 - w;
  // After the drags the pointer leaves for the button; the crop stays where the Out handle was let go.
  const follow = Math.min(right, Math.max(left, take.cursor[Math.min(t, m.out.f)][0] - w / 2));
  return track(f < 196 ? left : f < 256 ? interpolate(f, [200, 240], [left, right], {...clamp, easing: SETTLE}) : follow, w);
};

const Screen: React.FC<{name: FrameName; t: number}> = ({name, t}) => {
  const f = useCurrentFrame();
  if (name === "wide") {
    if (f >= FULL) return <Preview t={t} to={{x: 0, y: 0, w: 1920, h: 940}} radius={0}/>;
    if (f >= DONE) return <><Preview t={t} to={{x: 0, y: 0, w: 1340, h: 940}}/><Piece t={t} crop={{...card, w: 200}} to={place(1360, 150, 540, {...card, w: 200})}/><Piece t={t} crop={button} to={place(1360, 560, 540, button)}/></>;
    return <><Preview t={t} to={{x: 0, y: 0, w: 1340, h: 754}}/>
      <Piece t={t} crop={readout} to={place(1350, 190, 560, readout)}/>
      <Piece t={t} crop={button} to={place(1360, 420, 540, button)}/>
      <Piece t={t} crop={track(352, 1052)} to={place(0, 774, 1920, track(352, 1052))}/></>;
  }
  if (name === "phone") {
    if (f >= DONE) return <><Preview t={t} to={{x: 0, y: 20, w: 1080, h: 740}} focus="30% 50%"/><Piece t={t} crop={card} to={place(40, 782, 1000, card)}/></>;
    const zoom = closeUp(f, t);
    return <><Preview t={t} to={{x: 0, y: 0, w: 1080, h: 608}}/>
      <Piece t={t} crop={readout} to={place(10, 640, 1060, readout)}/>
      <Piece t={t} crop={zoom} to={place(0, 800, 1080, zoom)}/>
      <Piece t={t} crop={button} to={place(240, 1042, 600, button)}/></>;
  }
  const press = f >= 405, row = press ? button : readout, wideCard = {...card, w: 420};
  if (f >= DONE) return <><Preview t={t} to={{x: 0, y: 0, w: 1200, h: 620}} focus="35% 50%" radius={0}/><Piece t={t} crop={wideCard} to={place(0, 620, 1200, wideCard)}/></>;
  return <><Preview t={t} to={{x: 0, y: 0, w: 1200, h: 660}} radius={0}/>
    <Piece t={t} crop={row} to={press ? place(330, 672, 540, row) : place(177, 672, 846, row)}/>
    <Piece t={t} crop={track(352, 1052)} to={place(0, 792, 1200, track(352, 1052))}/></>;
};

export const frames = 640;
/** The step loops of the article and the picture in the list, cut from the same film. */
export const steps: [number, number][] = [[98, 190], [256, 348], [406, 506]];
export const thumb = 540;
export const Film: React.FC<FilmProps> = ({frame}) => {
  const f = useCurrentFrame();
  const t = Math.round(interpolate(f, time.map(k => k[0]), time.map(k => k[1]), clamp));
  return <Stage frame={frame} win={take} shots={[{at: 0, look: {x: 0, y: 0, w: take.w, h: take.h}}]} logoAt={590} lines={[
    {at: 0, text: "A car jumps over a dune."},
    {at: 98, text: "Drag In to just before it lands."},
    {at: 256, text: "Drag Out to just after it lands."},
    {at: 412, text: "Press Trim video."},
    {at: 506, text: "The short clip is the landing."},
  ]}>
    <Screen name={frame} t={t}/>
  </Stage>;
};

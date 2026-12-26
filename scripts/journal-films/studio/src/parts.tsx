// The few parts every journal film is made of: the stage with its words below, the recorded app, a picture laid over
// its card in the app, and the pointer.
import React, {createContext, useContext} from "react";
import {AbsoluteFill, Img, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame} from "remotion";
import {cameraAt, timeAt, type Rect, type Shot} from "./camera";
import {C, FONT, FRAMES, SETTLE, clamp, type FrameName} from "./theme";

export type Take = {w: number; h: number; frames: number; events: {f: number; e: string}[]; marks: Record<string, {f: number; box?: Rect}>; files: number[]; cursor: number[][]};
/** `steps`, `thumb`, `compare` and `sound` are read by render.mjs, not drawn. `sound`: the wide and phone film carry audio. */
export type FilmProps = {frame: FrameName; steps: [number, number][]; thumb: number; compare?: {before: string; after: string}; sound?: boolean};
export type Line = {at: number; text: string};

const View = createContext({crop: {x: 0, y: 0, w: 1, h: 1}, s: 1});

/** One sentence at a time under the picture; the last beat signs off with the small logo. */
const Words: React.FC<{lines: Line[]; name: FrameName; logoAt?: number}> = ({lines, name, logoAt = Infinity}) => {
  const f = useCurrentFrame(), {band, text, pad} = FRAMES[name];
  const show = (from: number, to: number) => interpolate(f, [from, from + 10, to - 8, to], [0, 1, 1, 0], {...clamp});
  return <div style={{position: "absolute", left: pad, right: pad, bottom: 0, height: band, fontFamily: FONT, fontWeight: 500, fontSize: text, letterSpacing: "-0.02em", lineHeight: 1.2, color: C.text}}>
    {lines.map((line, i) => {
      const end = Math.min(lines[i + 1]?.at ?? Infinity, logoAt), on = i === 0 ? interpolate(f, [end - 8, end], [1, 0], clamp) : end === Infinity ? interpolate(f, [line.at, line.at + 10], [0, 1], clamp) : show(line.at, end);
      const rise = i === 0 ? 0 : (1 - interpolate(f, [line.at, line.at + 16], [0, 1], {...clamp, easing: SETTLE})) * 14;
      return on > 0 && <div key={line.at} style={{position: "absolute", inset: 0, display: "flex", alignItems: "center", opacity: on, transform: `translateY(${rise}px)`}}>{line.text}</div>;
    })}
    {f >= logoAt && <div style={{position: "absolute", inset: 0, display: "flex", alignItems: "center", opacity: interpolate(f, [logoAt, logoAt + 12], [0, 1], clamp)}}>
      <Img src={staticFile("creativefield-logo-trim.png")} style={{height: band * 0.42}}/>
    </div>}
  </div>;
};

export const Stage: React.FC<{frame: FrameName; shots: Shot[]; win: {w: number; h: number}; lines: Line[]; logoAt?: number; children: React.ReactNode}> = ({frame: name, shots, win, lines, logoAt, children}) => {
  const f = useCurrentFrame(), {w, h, band} = FRAMES[name], crop = cameraAt(shots, f, name, win);
  return <AbsoluteFill style={{background: C.page}}>
    <div style={{position: "absolute", left: 0, top: 0, width: w, height: h - band, overflow: "hidden", background: C.page}}>
      <View.Provider value={{crop, s: w / crop.w}}>{children}</View.Provider>
    </div>
    {band > 0 && <Words lines={lines} name={name} logoAt={logoAt}/>}
  </AbsoluteFill>;
};

const placed = ({crop, s}: {crop: Rect; s: number}, r: Rect): React.CSSProperties => ({position: "absolute", left: (r.x - crop.x) * s, top: (r.y - crop.y) * s, width: r.w * s, height: r.h * s});

/** The recorded app and the film's own pointer. `carry` is the thing being dragged, which a recording cannot show. */
export const App: React.FC<{name: string; take: Take; time: [number, number][]; carry?: {img: string; from: number; to: number}; pointer?: [number, number]}> = ({name, take, time, carry, pointer = [0, Infinity]}) => {
  const f = useCurrentFrame(), view = useContext(View), t = Math.min(take.frames - 1, Math.max(0, timeAt(time, f)));
  return <>
    <Img src={staticFile(`takes/${name}/${take.files[t]}.jpg`)} style={placed(view, {x: 0, y: 0, w: take.w, h: take.h})}/>
    <Pointer take={take} t={t} show={interpolate(f, [pointer[0], pointer[0] + 8, pointer[1] - 8, pointer[1]], [0, 1, 1, 0], clamp)}
      carry={carry && t >= carry.from && t <= carry.to ? carry.img : undefined}/>
  </>;
};

const Pointer: React.FC<{take: Take; t: number; show: number; carry?: string}> = ({take, t, show, carry}) => {
  const {crop, s} = useContext(View), [x, y, down] = take.cursor[t];
  const last = [...take.events].reverse().find(e => e.e === "down" && e.f <= t), age = last && !carry ? t - last.f : 99;
  const size = 25 * Math.min(2.1, Math.max(1.35, s)), tile = 46 * s;
  if (show <= 0) return null;
  return <div style={{position: "absolute", left: (x - crop.x) * s, top: (y - crop.y) * s, opacity: show}}>
    {age < 16 && <div style={{position: "absolute", left: -size, top: -size, width: size * 2, height: size * 2, borderRadius: "50%", background: C.accent,
      opacity: interpolate(age, [0, 16], [0.45, 0]), transform: `scale(${interpolate(age, [0, 16], [0.3, 1.1], {easing: SETTLE})})`}}/>}
    {carry && <Img src={staticFile(carry)} style={{position: "absolute", left: size * 0.45, top: size * 0.6, width: tile, height: tile, borderRadius: tile * 0.17, objectFit: "cover", boxShadow: "0 10px 34px rgba(0,0,0,.45)"}}/>}
    <svg width={size} height={size * 1.25} viewBox="0 0 24 30" style={{position: "absolute", left: -size * 0.08, top: -size * 0.05, transform: `scale(${down ? 0.88 : 1})`, transformOrigin: "2px 1px", filter: "drop-shadow(0 2px 5px rgba(0,0,0,.45))"}}>
      <path d="M2 1 L2 23 L8 17.5 L12 27 L16 25.3 L12 16 L20 16 Z" fill="#fff" stroke="#111" strokeWidth="1.4" strokeLinejoin="round"/>
    </svg>
  </div>;
};

/** Paints over parts of the window the current step does not use (a toolbar the frame would cut in half). */
export const Hide: React.FC<{areas: Rect[]; from: number; to?: number}> = ({areas, from, to = Infinity}) => {
  const f = useCurrentFrame(), view = useContext(View);
  const show = interpolate(f, [from, from + 14], [0, 1], clamp) * (to === Infinity ? 1 : interpolate(f, [to - 14, to], [1, 0], clamp));
  return show > 0 && <>{areas.map((r, i) => <div key={i} style={{...placed(view, r), background: C.page, opacity: show}}/>)}</>;
};

/** A studio picture continues past its own edge: the backdrop fills the frame while the camera is close, then clears. */
export const Backdrop: React.FC<{color: string; show: [number, number][]}> = ({color, show}) => {
  const f = useCurrentFrame();
  return <AbsoluteFill style={{background: color, opacity: interpolate(f, show.map(k => k[0]), show.map(k => k[1]), clamp)}}/>;
};

/** A result in full size exactly over its card in the app: the camera can go close without the picture turning soft.
 *  `looks` are pictures of the same framing that wipe in one after another. */
export const Card: React.FC<{box: Rect; looks: {at: number; img: string}[]; from?: number; to?: number; radius?: number}> = ({box, looks, from = -99, to = Infinity, radius = 10}) => {
  const f = useCurrentFrame(), view = useContext(View);
  const show = interpolate(f, [from, from + 6], [0, 1], clamp) * (to === Infinity ? 1 : interpolate(f, [to - 6, to], [1, 0], clamp));
  if (show <= 0) return null;
  const full: React.CSSProperties = {position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover"};
  return <div style={{...placed(view, box), borderRadius: radius * view.s, overflow: "hidden", opacity: show}}>
    {looks.map((look, i) => {
      const p = i === 0 ? 1 : interpolate(f, [look.at, look.at + 13], [0, 1], {...clamp, easing: MOVE_IN}), edge = p * 125 - 12;
      if (p <= 0 || (looks[i + 1] && f > looks[i + 1].at + 13)) return null;
      const mask = p >= 1 ? undefined : `linear-gradient(100deg, #000 ${edge - 12}%, transparent ${edge}%)`;
      return <Img key={i} src={staticFile(look.img)} style={{...full, WebkitMaskImage: mask, maskImage: mask}}/>;
    })}
  </div>;
};
const MOVE_IN = (t: number) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

/** A finished clip exactly over its box, from film frame `from` to `to`; `start` skips seconds of the clip. */
export const Clip: React.FC<{box: Rect; video: string; from: number; to: number; start?: number; rate?: number; radius?: number; sound?: boolean; fade?: number}> = ({box, video, from, to, start = 0, rate = 1, radius = 10, sound = false, fade = 6}) => {
  const f = useCurrentFrame(), view = useContext(View);
  if (f < from || f >= to) return null;
  const show = fade ? interpolate(f, [from, from + fade, to - fade, to], [0, 1, 1, 0], clamp) : 1;
  return <div style={{...placed(view, box), borderRadius: radius * view.s, overflow: "hidden", opacity: show}}>
    <Sequence from={from} layout="none">
      <OffthreadVideo src={staticFile(video)} trimBefore={Math.round(start * 30)} playbackRate={rate} muted={!sound} style={{width: "100%", height: "100%", objectFit: "cover", display: "block"}}/>
    </Sequence>
  </div>;
};

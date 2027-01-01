// A clip gets the Extend video block on a canvas board and runs on past its old last frame. One real local run; the
// hands were filmed on a second board without pressing Generate again, the landed result on the board that ran.
import React from "react";
import {AbsoluteFill, OffthreadVideo, Sequence, staticFile, useCurrentFrame} from "remotion";
import type {Shot} from "../camera";
import {App, Stage, type FilmProps, type Take} from "../parts";
import {C, FONT, FRAMES, type FrameName} from "../theme";
import asked from "../takes/continue-shot-ask.json";
import landed from "../takes/continue-shot.json";

const ask = asked as unknown as Take, after = landed as unknown as Take;
// The extended clip: 141 frames at 24 a second; the first 73 are the clip that was wired in.
const LONG = "src/continue-shot-long.mp4", OLD_END = 73 / 24;
const PLAY = 330, JOIN = PLAY + Math.round(OLD_END * 30);
const shots: Shot[] = [
  {at: 0, look: {x: 300, y: 100, w: 840, h: 600}, phone: {x: 420, y: 100, w: 520, h: 600}},
  // The block fills the frame while the sentence is typed and the length is picked.
  {at: 142, move: 26, look: {x: 500, y: 255, w: 800, h: 505}, phone: {x: 975, y: 280, w: 350, h: 390}},
  {at: 262, move: 1, look: {x: 150, y: 220, w: 1150, h: 500}, phone: {x: 900, y: 250, w: 440, h: 420}},
];

/** The longer clip over the whole picture, from `start` seconds. */
const Long: React.FC<{from: number; start: number}> = ({from, start}) => <AbsoluteFill>
  <Sequence from={from} layout="none">
    <OffthreadVideo muted src={staticFile(LONG)} trimBefore={Math.round(start * 30)} style={{width: "100%", height: "100%", objectFit: "cover", objectPosition: "50% 62%"}}/>
  </Sequence>
</AbsoluteFill>;
/** Which part of the clip is on screen, quiet, in the band beside the sentence. */
const Tag: React.FC<{frame: FrameName}> = ({frame}) => {
  const f = useCurrentFrame(), {band, pad} = FRAMES[frame];
  if (!band || f < PLAY || f >= 510) return null;
  const place: React.CSSProperties = frame === "phone" ? {left: pad, bottom: band - 52} : {right: pad, bottom: (band - 46) / 2};
  return <div style={{position: "absolute", ...place, height: 46, padding: "0 22px", borderRadius: 23, display: "flex", alignItems: "center", background: "#1d2023", color: C.quiet, fontFamily: FONT, fontWeight: 500, fontSize: 30}}>{f < JOIN ? "First clip" : "New seconds"}</div>;
};

export const frames = 565;
export const steps: [number, number][] = [[50, 140], [140, 262], [236, 390]];
export const thumb = 10;
export const Film: React.FC<FilmProps> = ({frame}) => {
  const f = useCurrentFrame();
  return <AbsoluteFill>
    <Stage frame={frame} win={ask} shots={shots} logoAt={518} lines={[
      {at: 0, text: "A clip, carried on past its end."},
      {at: 45, text: "Add Extend video to a clip."},
      {at: 135, text: "Say what happens next."},
      {at: 262, text: "The longer clip lands beside it."},
      {at: JOIN, text: "No jump where the old end was."},
    ]}>
      {f < 45 && <Long from={0} start={2.3}/>}
      {f >= 45 && f < 262 && <App name="continue-shot-ask" take={ask} pointer={[45, 9000]}
        time={[[45, 50], [70, 75], [90, 132], [112, 190], [135, 262], [185, 392], [200, 428], [215, 490], [230, 542], [248, 580], [262, 636]]}/>}
      {f >= 262 && f < PLAY && <App name="continue-shot" take={after} time={[[262, 30], [288, 108], [PLAY, 150]]} pointer={[262, 9000]}/>}
      {f >= PLAY && <Long from={PLAY} start={0}/>}
    </Stage>
    <Tag frame={frame}/>
  </AbsoluteFill>;
};

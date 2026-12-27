import React from "react";
import {useCurrentFrame} from "remotion";
import type {Rect} from "../camera";
import {type Picture, whole, Full, Row, ROOMS, scenes} from "../scene";
import {Stage, type FilmProps, type Take} from "../parts";
import {type FrameName} from "../theme";
import data from "../takes/virtual-fitting.json";

const take = data as unknown as Take, m = take.marks;

const PERSON: Picture = {img: "src/vf-mara.png", w: 1376, h: 3040, ground: "#ece9e5"}, JACKET: Picture = {img: "src/vf-jacket.png", w: 1024, h: 1024, ground: "#fdfdfd"};
const RESULT: Picture = {img: "src/vf-result.png", w: 688, h: 1520, ground: "#ece9e5"};
// Film frame to recording frame: the hands keep their pace, the wait for the run is cut.
const time: [number, number][] = [[44, 30], [52, 45], [110, 112], [140, 132], [141, 177], [146, 186], [210, 236], [213, 240], [214, 276], [245, 310], [268, 336], [280, 343], [281, m.done.f]];
const {Work, Insert, Split, Grow} = scenes("virtual-fitting", take, time);
// Rectangles of the recorded window (CSS px).
const pick = {x: 92, y: 160, w: 600, h: 545}, block = {x: 762, y: 274, w: 268, h: 276}, board = {x: 762, y: 236, w: 450, h: 350};

const Scenes: React.FC<{frame: FrameName}> = ({frame}) => {
  const f = useCurrentFrame();
  if (f < 45) return <Full frame={frame} picture={RESULT}/>;
  if (f < 141) return <Work frame={frame} room={whole(frame)} look={pick}/>;
  if (f < 214) return <Split frame={frame} picture={PERSON}><Insert frame={frame} room={ROOMS[frame].work} rows={318} open={146}/></Split>;
  if (f < 281) return <Split frame={frame} picture={JACKET} look={block}/>;
  if (f < 322) return <Grow frame={frame} look={board} box={m.picture2.box!} picture={RESULT} at={[292, 320]}/>;
  if (f < 382) return <Full frame={frame} picture={RESULT}/>;
  if (f < 472) return <Row frame={frame} pictures={[PERSON, JACKET, RESULT]}/>;
  return <Full frame={frame} picture={RESULT}/>;
};

export const frames = 540;
/** The step loops of the article and the picture in the list, cut from the same film. */
export const steps: [number, number][] = [[45, 141], [141, 221], [222, 322]];
export const thumb = 340;
export const compare = {before: "src/vf-mara.png", after: "src/vf-result.png"};
export const Film: React.FC<FilmProps> = ({frame}) => <Stage frame={frame} win={take} shots={[{at: 0, look: {x: 0, y: 0, w: take.w, h: take.h}}]} logoAt={495} lines={[
  {at: 0, text: "The same person in a new jacket."},
  {at: 48, text: "Pick the person, then the jacket."},
  {at: 145, text: "Choose Try on from the plus."},
  {at: 240, text: "Press Generate. No words needed."},
  {at: 384, text: "Person, jacket and result."},
]}>
  <Scenes frame={frame}/>
</Stage>;

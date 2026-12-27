import React from "react";
import {useCurrentFrame} from "remotion";
import type {Rect} from "../camera";
import {contain} from "../pane";
import {type Picture, Shot, whole, Full, Row, ROOMS, scenes} from "../scene";
import {Hide, Stage, type FilmProps, type Take} from "../parts";
import {type FrameName} from "../theme";
import data from "../takes/extract-swatches.json";

const take = data as unknown as Take, m = take.marks;

const SHOE: Picture = {img: "src/es-shoe.png", w: 1776, h: 1184, ground: "#fbfbfa"}, PACK: Picture = {img: "src/es-pack.png", w: 2112, h: 2112, ground: "#d5d5d1"};
const SUEDE: Picture = {img: "src/es-suede.png", w: 1248, h: 832}, YELLOW: Picture = {img: "src/es-pocket.png", w: 1024, h: 1024, ground: "#d5d5d1"};
// Film frame to recording frame: the hands keep their pace, both waits for the runs are cut.
// The swap block comes in with typing under way: its empty hint text names a piece of seating.
const time: [number, number][] = [[44, 180], [45, 180], [72, 232], [73, 250], [98, 288], [104, 292], [105, 327], [144, 358], [150, 372], [151, m.palette.f + 2], [196, 700], [197, 740], [208, 751], [228, 812], [229, 848], [240, 866], [250, 882], [290, 939], [300, 987], [306, 993],
  [307, m.sampled.f], [345, m.sampled.f + 6], [346, 1330], [350, 1337], [366, 1352], [394, 1394], [397, 1397], [398, 1470], [465, 1542], [478, 1568], [488, 1573], [489, m.done.f]];
const {Work, Insert, Split, Grow} = scenes("extract-swatches", take, time);
// Rectangles of the recorded window (CSS px).
const near = {x: 112, y: 72, w: 410, h: 300};
// Around the sneaker: the board title, the panel edge and its name above, the toolbar and the bag below.
const around = [{x: 60, y: 60, w: 520, h: 40}, {x: 60, y: 100, w: 63, h: 24}, {x: 60, y: 368, w: 520, h: 60}];
const menu = {x: 500, y: 391, w: 262, h: 220}, block = {x: 496, y: 216, w: 232, h: 196}, colours = {x: 740, y: 264, w: 462, h: 101}, material = {x: 496, y: 216, w: 232, h: 258}, typing = {x: 496, y: 216, w: 232, h: 240};
const cut = {x: 721, y: 441, w: 344, h: 230}, swap = {x: 1119, y: 372, w: 234, h: 242}, board = {x: 1112, y: 340, w: 570, h: 306};
const rows = {wide: {still: {x: 0, y: 24, w: 1920, h: 580}, work: {x: 40, y: 630, w: 1840, h: 290}}, phone: {still: {x: 0, y: 40, w: 1080, h: 720}, work: {x: 20, y: 820, w: 1040, h: 260}}, step: {still: {x: 0, y: 20, w: 1200, h: 610}, work: {x: 20, y: 650, w: 1160, h: 236}}};

const Scenes: React.FC<{frame: FrameName}> = ({frame}) => {
  const f = useCurrentFrame();
  if (f < 45) return <Row frame={frame} pictures={[SHOE, YELLOW]} stack/>;
  if (f < 73) return <Work frame={frame} room={whole(frame)} look={near}><Hide from={-20} areas={around}/></Work>;
  if (f < 105) return <Split frame={frame} picture={SHOE} look={menu}/>;
  if (f < 151) return <Split frame={frame} picture={SHOE} look={block}/>;
  if (f < 197) return <><Shot box={contain(SHOE, rows[frame].still)} picture={SHOE} radius={14}/><Work frame={frame} room={rows[frame].work} look={colours}/></>;
  if (f < 307) return <Split frame={frame} picture={SHOE} look={f < 229 ? material : typing}/>;
  if (f < 346) return <Grow frame={frame} look={cut} box={m.sample.box!} picture={SUEDE} at={[314, 338]}/>;
  if (f < 398) return <Split frame={frame} picture={SUEDE}><Insert frame={frame} room={ROOMS[frame].work} rows={238} open={350}/></Split>;
  if (f < 489) return <Split frame={frame} picture={PACK} look={swap}/>;
  if (f < 525) return <Grow frame={frame} look={board} box={m.picture3.box!} picture={YELLOW} at={[495, 521]} hide={[{x: 740, y: 260, w: 480, h: 104}, {x: 1190, y: 330, w: 90, h: 45}]}/>;
  if (f < 575) return <Full frame={frame} picture={YELLOW}/>;
  return <Row frame={frame} pictures={[SHOE, YELLOW]} stack/>;
};

export const frames = 630;
/** The step loops of the article and the picture in the list, cut from the same film. */
export const steps: [number, number][] = [[45, 151], [197, 346], [398, 525]];
export const thumb = 550;
export const Film: React.FC<FilmProps> = ({frame}) => <Stage frame={frame} win={take} shots={[{at: 0, look: {x: 0, y: 0, w: take.w, h: take.h}}]} logoAt={585} lines={[
  {at: 0, text: "A shoe gave this bag its yellow."},
  {at: 48, text: "Press plus: Extract reads colours."},
  {at: 200, text: "It can also cut out a material."},
  {at: 350, text: "Material swap puts it on the bag."},
  {at: 528, text: "The pocket now wears the suede."},
]}>
  <Scenes frame={frame}/>
</Stage>;

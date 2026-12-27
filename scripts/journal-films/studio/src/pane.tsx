// Two crops of one take in one frame: the picture on one side (on top in the tall frames), the control on the other.
import React from "react";
import {Img, staticFile} from "remotion";
import {fit, type Rect} from "./camera";
import {App, Stage, type Take} from "./parts";
import {C, FRAMES, type FrameName} from "./theme";

/** The picture area of a frame, without the band for the words. */
export const area = (frame: FrameName) => ({w: FRAMES[frame].w, h: FRAMES[frame].h - FRAMES[frame].band});

/** The largest box of the rectangle's shape, centred in the room. */
export function contain(shape: {w: number; h: number}, room: Rect): Rect {
  const k = Math.min(room.w / shape.w, room.h / shape.h), w = shape.w * k, h = shape.h * k;
  return {x: room.x + (room.w - w) / 2, y: room.y + (room.h - h) / 2, w, h};
}

/** A part of the recorded window in a box of its own. The box takes the part's shape and `radius` (in window pixels), so nothing around it shows. */
export const Pane: React.FC<{frame: FrameName; room: Rect; look: Rect; name: string; take: Take; time: [number, number][]; pointer?: [number, number]; radius?: number; children?: React.ReactNode}> = ({frame, room, look, name, take, time, pointer, radius = 0, children}) => {
  const {w} = FRAMES[frame], {h} = area(frame), box = contain(look, room), crop = fit(look, w / h, take), s = w / crop.w, k = box.w / (look.w * s);
  return <div style={{position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, overflow: "hidden", borderRadius: radius * box.w / look.w, background: C.page}}>
    <div style={{position: "absolute", width: FRAMES[frame].w, height: FRAMES[frame].h, left: -(look.x - crop.x) * s * k, top: -(look.y - crop.y) * s * k, transform: `scale(${k})`, transformOrigin: "0 0"}}>
      <Stage frame={frame} win={take} shots={[{at: 0, look, phone: look}]} lines={[]}>
        <App name={name} take={take} time={time} pointer={pointer ?? [-20, 100000]}/>
        {children}
      </Stage>
    </div>
  </div>;
};

/** A finished picture whole in the middle of the room, or filling it with `fill` as the height that stays (0 top, 1 bottom). */
export const Still: React.FC<{img: string; room: Rect; radius?: number; fill?: number}> = ({img, room, radius = 14, fill}) => {
  const box = fill === undefined ? contain({w: 1, h: 1}, room) : room;
  return <Img src={staticFile(img)} style={{position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h, borderRadius: radius, objectFit: "cover", objectPosition: `50% ${(fill ?? 0.5) * 100}%`}}/>;
};

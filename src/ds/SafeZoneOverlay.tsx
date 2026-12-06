import type {CSSProperties} from "react";
import {safeZoneLayout,type SafeZoneId} from "./safe-zones";
import "./safe-zone-guide.css";

/** Safe-zone and rule-of-thirds guide over a picture or video in MediaViewer (user 2026-12-05: "design them
 *  professionally and sleek"). HTML layers placed in percent, so every line stays one device pixel at any size: the
 *  platform's crop dims the rest, the bands its buttons and captions cover are finely hatched, and the safe area is
 *  marked by viewfinder corners instead of a dashed box. In its own file so components.tsx does not grow. */
const box = (x: number, y: number, w: number, h: number): CSSProperties => ({left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%`});

export function SafeZoneOverlay({ mediaAspect, guide }: { mediaAspect: number; guide: SafeZoneId }) {
  if (guide === "off") return null;
  if (guide === "thirds") {
    return (
      <div className="ds-guide" aria-hidden="true">
        {[1 / 3, 2 / 3].map(at => <span key={`v${at}`} className="ds-guide__third" style={box(at, 0, 0, 1)} data-axis="v" />)}
        {[1 / 3, 2 / 3].map(at => <span key={`h${at}`} className="ds-guide__third" style={box(0, at, 1, 0)} data-axis="h" />)}
      </div>
    );
  }
  const { crop, safe } = safeZoneLayout(mediaAspect, guide);
  const right = crop.x + crop.w, bottom = crop.y + crop.h, sRight = safe.x + safe.w, sBottom = safe.y + safe.h;
  const parts: Array<[string, CSSProperties]> = [];
  /* Outside the platform's crop: dimmed. */
  if (crop.y > 0) parts.push(["dim", box(0, 0, 1, crop.y)]);
  if (bottom < 1) parts.push(["dim", box(0, bottom, 1, 1 - bottom)]);
  if (crop.x > 0) parts.push(["dim", box(0, crop.y, crop.x, crop.h)]);
  if (right < 1) parts.push(["dim", box(right, crop.y, 1 - right, crop.h)]);
  /* Inside the crop but under the platform's buttons and captions: hatched. */
  if (safe.y > crop.y) parts.push(["chrome", box(crop.x, crop.y, crop.w, safe.y - crop.y)]);
  if (sBottom < bottom) parts.push(["chrome", box(crop.x, sBottom, crop.w, bottom - sBottom)]);
  if (safe.x > crop.x) parts.push(["chrome", box(crop.x, safe.y, safe.x - crop.x, safe.h)]);
  if (sRight < right) parts.push(["chrome", box(sRight, safe.y, right - sRight, safe.h)]);
  return (
    <div className="ds-guide" aria-hidden="true">
      {parts.map(([kind, style], index) => <span key={index} className={`ds-guide__${kind}`} style={style} />)}
      <span className="ds-guide__crop" style={box(crop.x, crop.y, crop.w, crop.h)} />
      <span className="ds-guide__safe" style={box(safe.x, safe.y, safe.w, safe.h)} />
    </div>
  );
}

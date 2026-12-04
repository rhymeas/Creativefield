import {safeZoneLayout,type SafeZoneId} from "./safe-zones";
import "./safe-zone-guide.css";

/** Safe-zone and rule-of-thirds guide over a picture or video in MediaViewer: platform crop dimmed, UI chrome marked.
 *  In its own file so components.tsx does not grow. */
export function SafeZoneOverlay({ mediaAspect, guide }: { mediaAspect: number; guide: SafeZoneId }) {
  if (guide === "off") return null;
  if (guide === "thirds") {
    return (
      <svg className="ds-viewer__guide" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <line className="ds-viewer__guide-third" x1={33.333} y1={0} x2={33.333} y2={100} vectorEffect="nonScalingStroke" />
        <line className="ds-viewer__guide-third" x1={66.667} y1={0} x2={66.667} y2={100} vectorEffect="nonScalingStroke" />
        <line className="ds-viewer__guide-third" x1={0} y1={33.333} x2={100} y2={33.333} vectorEffect="nonScalingStroke" />
        <line className="ds-viewer__guide-third" x1={0} y1={66.667} x2={100} y2={66.667} vectorEffect="nonScalingStroke" />
      </svg>
    );
  }
  const { crop, safe } = safeZoneLayout(mediaAspect, guide);
  const cx = crop.x * 100, cy = crop.y * 100, cw = crop.w * 100, ch = crop.h * 100;
  const sx = safe.x * 100, sy = safe.y * 100, sw = safe.w * 100, sh = safe.h * 100;
  return (
    <svg className="ds-viewer__guide" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {cy > 0 && <rect className="ds-viewer__guide-dim" x={0} y={0} width={100} height={cy} />}
      {cy + ch < 100 && <rect className="ds-viewer__guide-dim" x={0} y={cy + ch} width={100} height={100 - (cy + ch)} />}
      {cx > 0 && <rect className="ds-viewer__guide-dim" x={0} y={cy} width={cx} height={ch} />}
      {cx + cw < 100 && <rect className="ds-viewer__guide-dim" x={cx + cw} y={cy} width={100 - (cx + cw)} height={ch} />}
      {sy > cy && <rect className="ds-viewer__guide-danger" x={cx} y={cy} width={cw} height={sy - cy} />}
      {sy + sh < cy + ch && <rect className="ds-viewer__guide-danger" x={cx} y={sy + sh} width={cw} height={cy + ch - (sy + sh)} />}
      {sx > cx && <rect className="ds-viewer__guide-danger" x={cx} y={sy} width={sx - cx} height={sh} />}
      {sx + sw < cx + cw && <rect className="ds-viewer__guide-danger" x={sx + sw} y={sy} width={cx + cw - (sx + sw)} height={sh} />}
      <rect className="ds-viewer__guide-crop" x={cx} y={cy} width={cw} height={ch} fill="none" vectorEffect="nonScalingStroke" />
      <rect className="ds-viewer__guide-safe" x={sx} y={sy} width={sw} height={sh} fill="none" vectorEffect="nonScalingStroke" />
    </svg>
  );
}

/** Normalized [0, 1] social safe-zone & composition geometry for MediaViewer across every workspace.
 *  Pure math: zero DOM, React or canvas coupling. */
export type SafeZoneId = "off" | "thirds" | "tiktok" | "reels" | "shorts" | "youtube";

export type SafeZoneRect = { x: number; y: number; w: number; h: number };

export type SafeZonePreset = {
  id: SafeZoneId;
  label: string;
  /** Target output aspect ratio (w / h) when cropping a frame for this platform; omitted for full-frame grids. */
  aspect?: number;
  /** Platform UI chrome margins (captions, action rail, header) as fractions of the cropped frame. */
  insets: { top: number; right: number; bottom: number; left: number };
};

export const SAFE_ZONES: readonly SafeZonePreset[] = [
  { id: "off", label: "Off", insets: { top: 0, right: 0, bottom: 0, left: 0 } },
  { id: "thirds", label: "Rule of thirds", insets: { top: 0, right: 0, bottom: 0, left: 0 } },
  { id: "tiktok", label: "TikTok 9:16", aspect: 9 / 16, insets: { top: 0.12, right: 0.16, bottom: 0.24, left: 0.04 } },
  { id: "reels", label: "Reels 9:16", aspect: 9 / 16, insets: { top: 0.14, right: 0.15, bottom: 0.22, left: 0.04 } },
  { id: "shorts", label: "Shorts 9:16", aspect: 9 / 16, insets: { top: 0.13, right: 0.16, bottom: 0.22, left: 0.04 } },
  { id: "youtube", label: "YouTube 16:9", aspect: 16 / 9, insets: { top: 0.10, right: 0.05, bottom: 0.14, left: 0.05 } },
];

export const safeZoneLabel = (id: SafeZoneId): string => SAFE_ZONES.find(z => z.id === id)?.label ?? "Guides";

/** Largest centered rectangle of aspect `targetAspect` inside `[0, 1]^2` of source ratio `mediaAspect`,
 *  plus the inner safe rectangle inside platform UI chrome margins. */
export function safeZoneLayout(
  mediaAspect: number,
  presetId: SafeZoneId,
): { preset: SafeZonePreset; crop: SafeZoneRect; safe: SafeZoneRect } {
  const preset = SAFE_ZONES.find(z => z.id === presetId) ?? SAFE_ZONES[0];
  const srcAspect = Number.isFinite(mediaAspect) && mediaAspect > 0 ? mediaAspect : 1;

  let w = 1;
  let h = 1;
  if (preset.aspect && Number.isFinite(preset.aspect) && preset.aspect > 0) {
    if (srcAspect > preset.aspect) {
      w = preset.aspect / srcAspect;
      h = 1;
    } else if (srcAspect < preset.aspect) {
      w = 1;
      h = srcAspect / preset.aspect;
    }
  }
  const x = (1 - w) / 2;
  const y = (1 - h) / 2;
  const crop: SafeZoneRect = { x, y, w, h };

  const { top, right, bottom, left } = preset.insets;
  const safe: SafeZoneRect = {
    x: x + left * w,
    y: y + top * h,
    w: Math.max(0.01, w * (1 - left - right)),
    h: Math.max(0.01, h * (1 - top - bottom)),
  };

  return { preset, crop, safe };
}

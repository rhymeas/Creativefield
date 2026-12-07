import { useRef, useState } from "react";
import { ColorPicker, FloatingPanel, LayerRow, Swatches } from "../../ds";
import type { Doc } from "./doc";
import type { Channels } from "./render";
import { backgroundOf, setBackground } from "./background-layer";
import { COLORS } from "./editor-presets";

/**
 * The background layer at the bottom of the Layers list. A click on it opens the colour picker right there;
 * the eye shows or hides it (hidden = transparent background). Colour drags fold into one undo step.
 */
export function BackgroundRow({ doc, apply, applyLive }: { doc: Doc; apply: (doc: Doc) => void; applyLive: (key: string, make: (d: Doc) => Doc) => void }) {
  const bg = backgroundOf(doc);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  /* Picking a colour shows the background: choosing one for a hidden layer would do nothing visible. */
  const pick = (color: string) => applyLive("background-color", (d) => setBackground(d, { color, visible: true }));
  return (
    <>
      <LayerRow name="Background colour" swatch={bg.color} thumb={<span ref={anchor} />} visible={bg.visible} selected={open} onSelect={() => setOpen((o) => !o)} onToggle={() => apply(setBackground(doc, { visible: !bg.visible }))} />
      <FloatingPanel open={open} title="Background colour" anchor={anchor} onClose={() => setOpen(false)}>
        <ColorPicker label="Background colour" value={bg.color} onChange={pick} />
        <Swatches label="Quick colours" colors={COLORS} value={bg.color} onChange={pick} />
      </FloatingPanel>
    </>
  );
}

/** The Channels tab: the composite and each colour channel, each with its own eye. */
export function ChannelRows({ channels, thumbs, setChannels }: { channels: Channels; thumbs: Partial<Record<"rgb" | keyof Channels, string>>; setChannels: (update: (c: Channels) => Channels) => void }) {
  const thumb = (key: "rgb" | keyof Channels) => (thumbs[key] ? <img src={thumbs[key]} alt="" /> : undefined);
  const rgb = channels.r && channels.g && channels.b;
  const rows: Array<[string, keyof Channels]> = [["Red", "r"], ["Green", "g"], ["Blue", "b"], ["Alpha", "a"]];
  return (
    <>
      <LayerRow name="RGB" thumb={thumb("rgb")} visible={rgb} selected={false} onSelect={() => {}} onToggle={() => setChannels((c) => ({ ...c, r: !rgb, g: !rgb, b: !rgb }))} />
      {rows.map(([name, key]) => <LayerRow key={key} name={name} thumb={thumb(key)} visible={channels[key]} selected={false} onSelect={() => {}} onToggle={() => setChannels((c) => ({ ...c, [key]: !c[key] }))} />)}
    </>
  );
}

import {useState,type ReactNode} from "react";
import {Meta} from "./index";
import {AngleSweepViewer,type SweepFrame} from "./AngleSweepViewer";
import {CameraPathPreview} from "./CameraPathPreview";
import {CompareStrip} from "./CompareStrip";
import {CompareWipe,MaskOverlay,DriftOverlay} from "./PrecisionCompare";

/* Compare and camera previews for the #ds showcase: the precision wipe with mask and drift overlays, the swap-check strip,
   the camera path preview and the angle sweep. Moved unchanged out of Showcase.tsx (line limit, 2026-12-07). */
type SectionFrame=(props:{title:string;children:ReactNode})=>ReactNode;

/** Demo views for the sweep viewer: a near and a far shape shifting at different speeds, like parallax. */
const sweepDemoFrames:SweepFrame[]=Array.from({length:9},(_,i)=>{const t=i-4;const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320"><rect width="320" height="320" fill="#16181b"/><circle cx="${210-t*6}" cy="120" r="46" fill="#2a2f36"/><rect x="${96-t*16}" y="140" width="110" height="140" rx="16" fill="#3a414b"/></svg>`;return {src:`data:image/svg+xml,${encodeURIComponent(svg)}`,label:t===0?"Original":t<0?`Left ${-t}`:`Right ${t}`};});

export function CompareDemos({Section}:{Section:SectionFrame}){
  const [sweepIndex, setSweepIndex] = useState(4);
  return <>
      <Section title="Precision compare and mask overlays">
        <Meta>Illustrative overlay fixtures; protected-region metrics appear only after a measured run.</Meta>
        <CompareWipe before="/reels/wan22-i2v-5b.png" after="/reels/wan22-i2v-14b.png"
          overlay={<MaskOverlay src={'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="832" height="480"><rect width="832" height="480" fill="black"/><rect x="200" y="140" width="300" height="200" fill="white"/></svg>')}/>}/>
        <CompareWipe before="/reels/wan22-i2v-5b.png" after="/reels/wan22-i2v-5b.png"
          overlay={<DriftOverlay src={'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="832" height="480"><rect width="832" height="480" fill="black"/><circle cx="620" cy="200" r="30" fill="white"/></svg>')}/>}/>
      </Section>

      <Section title="Compare strip (swap check)">
        <div style={{ maxWidth: 520 }}>
          <CompareStrip label="Swap check" items={[{ src: "/reels/wan22-i2v-5b.png", label: "Scene" }, { src: "/reels/wan22-i2v-14b.png", label: "Reference 1" }, { src: "/reels/wan22-i2v-5b.png", label: "Result" }]} />
        </div>
      </Section>

      <Section title="Camera path preview (before rendering)">
        <div style={{ maxWidth: 360 }}>
          <CameraPathPreview src="/reels/wan22-i2v-5b.png" alt="Demo start frame" pose="Pan Right" speed={1.2} />
        </div>
      </Section>

      <Section title="Angle sweep (scrub camera views)">
        <div style={{ maxWidth: 360 }}>
          <AngleSweepViewer frames={sweepDemoFrames} originalIndex={4} index={sweepIndex} onIndex={setSweepIndex} onSave={() => {}} reliableSteps={2} />
        </div>
      </Section>
  </>;
}

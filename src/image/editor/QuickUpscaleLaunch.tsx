import {Button} from "../../ds";

/* Quick upscale at the top centre of the picture. Only its own buttons take the pointer, so a selection drag that
   starts on the picture is never swallowed (see editor.css .cf-editor-topstack). Hover or focus shows the two modes. The main button has no hover tag: it would cover the two modes that open
   right under it (user 2026-12-10); the modes carry their own tags. With a selection there is one way only: the
   selected areas are redrawn with fine detail at the picture's size (selection-sharpen.ts), so one button, no modes. */
export function QuickUpscaleLaunch({busy,detail,selection,onRun}:{busy:boolean;/** The detailed route is installed. */detail:boolean;/** A selection exists and the detailed route can sharpen it. */selection?:boolean;onRun:(mode:"fast"|"detail")=>void}){
  if(selection)return <div className="cf-editor-topstack"><div className="cf-editor-quicklaunch">
    <Button data-once variant="surface" disabled={busy} onClick={()=>onRun("detail")} title="Redraws the selected areas with fine detail; the picture keeps its size">Quick upscale selection</Button>
  </div></div>;
  return <div className="cf-editor-topstack"><div className="cf-editor-quicklaunch">
    <Button data-once variant="surface" disabled={busy} onClick={()=>onRun("fast")}>Quick upscale</Button>
    <div className="cf-editor-quickchoices" role="group" aria-label="Quick upscale mode">
      <Button data-once variant="surface" disabled={busy} onClick={()=>onRun("fast")} title="Fast: enlarges what you see on screen, about 5 s">Fast</Button>
      <Button data-once variant="surface" disabled={busy||!detail} onClick={()=>onRun("detail")} title="Detailed: redraws what you see on screen with fine detail, colours stay, 2x canvas">Detailed</Button>
    </div>
  </div></div>;
}

/* The desktop app's own minimise, maximise and close buttons (rule 92). The window has no system frame, so
   these sit fixed in its top right corner, over the end of the top bar, on every screen. In a browser, and
   on macOS (which keeps its own buttons), there is no window API and nothing is drawn.
   Styles: src/ds/desktop.css. */
import {Copy, Minus, Square, X} from "lucide-react";
import {useEffect, useState} from "react";
import {platform, type WindowApi} from "../platform/bridge";

export function WindowControls({api = platform.window}: {api?: WindowApi}) {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!api) return;
    let live = true;
    void api.isMaximized().then(value => { if (live) setMaximized(value); });
    const stop = api.subscribe(setMaximized);
    return () => { live = false; stop(); };
  }, [api]);
  if (!api) return null;
  return (
    <div className="ds-windowctl" role="group" aria-label="Window">
      <button type="button" className="ds-windowctl__button" title="Minimise" aria-label="Minimise" onClick={() => void api.minimize()}><Minus size={14} aria-hidden /></button>
      <button type="button" className="ds-windowctl__button" title={maximized ? "Restore" : "Maximise"} aria-label={maximized ? "Restore" : "Maximise"} onClick={() => void api.toggleMaximize()}>
        {maximized ? <Copy size={12} aria-hidden /> : <Square size={12} aria-hidden />}
      </button>
      <button type="button" className="ds-windowctl__button" title="Close" aria-label="Close" onClick={() => void api.close()}><X size={14} aria-hidden /></button>
    </div>
  );
}

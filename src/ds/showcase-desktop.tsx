/* Showcase: the desktop window's own buttons (rule 92), shown in place with a stand-in window API. */
import {useEffect, useState} from "react";
import type {WindowApi} from "../platform/bridge";
import {LogView} from "./LogView";
import {WindowControls} from "./WindowControls";

export function WindowControlsDemo() {
  const [listeners] = useState(() => new Set<(maximized: boolean) => void>());
  const [state] = useState({maximized: false});
  const api: WindowApi = {
    minimize: async () => {},
    close: async () => {},
    toggleMaximize: async () => { state.maximized = !state.maximized; listeners.forEach(listener => listener(state.maximized)); },
    isMaximized: async () => state.maximized,
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  return <div className="ds-windowctl-demo"><WindowControls api={api} /></div>;
}

/* Showcase: LogView (Developer Mode logs). A new line arrives every second; scroll up and it stops following. */
export function LogViewDemo() {
  const [lines, setLines] = useState(() => Array.from({length: 40}, (_, i) => `[start] Step ${i + 1} done`));
  useEffect(() => {
    const timer = window.setInterval(() => setLines(list => [...list.slice(-300), `[server] Request ${list.length + 1} answered in ${(list.length * 7) % 90} ms`]), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <LogView label="Example log" lines={lines} />;
}

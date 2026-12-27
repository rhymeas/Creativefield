import {useEffect, useState} from "react";
import {followSetup, setupRunning, setupTimeline} from "./setup-running";

export function useSetupTimeline() {
  const [timeline, setTimeline] = useState(setupTimeline);
  useEffect(() => { setTimeline(setupTimeline()); return followSetup(() => setTimeline(setupTimeline())); }, []);
  return timeline;
}

/** Only the one sentence: a screen that says no more than that is redrawn only when it changes, not with every number. */
export function useSetupLine() {
  const [line, setLine] = useState(setupRunning);
  useEffect(() => { setLine(setupRunning()); return followSetup(() => setLine(setupRunning())); }, []);
  return line;
}

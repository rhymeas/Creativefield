// Developer Mode only (navigation.settings.logs): the app's and the engine's logs, read again every 3 seconds while
// the page is on screen (paused while the window or tab is hidden). Names and choices come from developer-logs.ts;
// the server reads the files and hides secrets (server/diagnostics.ts).
import {useCallback, useEffect, useRef, useState} from "react";
import {Block, Button, LogView, Meta, Notice, Row, Toolbar, useCopy} from "../ds";
import {workspacePath, type Call} from "./api";
import {LOG_REFRESH_MS, logLabel, logOptions, pickLog, type LogFile, type LogTail} from "./developer-logs";

export function DeveloperLogs({call, workspaceId}: {call: Call; workspaceId: string}) {
  const [files, setFiles] = useState<LogFile[] | null>(null);
  const [tail, setTail] = useState<LogTail | null>(null);
  const [error, setError] = useState("");
  const [copied, copy] = useCopy();
  const chosen = useRef<string | null>(null);
  const reads = useRef(0);
  const current = files ? pickLog(files, chosen.current) : null;

  const read = useCallback(async () => {
    const mine = ++reads.current;
    try {
      const list = (await call<{files: LogFile[]}>(workspacePath(workspaceId, "logs"))).files;
      const name = pickLog(list, chosen.current);
      const next = name ? await call<LogTail>(workspacePath(workspaceId, `logs/${encodeURIComponent(name)}`)) : null;
      if (mine !== reads.current) return; // a newer read (another log was chosen) answers instead
      setFiles(list); setTail(next); setError("");
    } catch (cause) {
      if (mine === reads.current) setError((cause as Error).message);
    }
  }, [call, workspaceId]);

  useEffect(() => {
    let live = true, running = false, timer: number | undefined;
    const tick = async () => {
      if (!live || running || document.visibilityState !== "visible") return;
      running = true;
      await read();
      running = false;
      if (live) timer = window.setTimeout(() => void tick(), LOG_REFRESH_MS);
    };
    const wake = () => { window.clearTimeout(timer); void tick(); };
    void tick();
    document.addEventListener("visibilitychange", wake);
    return () => { live = false; window.clearTimeout(timer); document.removeEventListener("visibilitychange", wake); };
  }, [read]);

  const choose = (name: string) => { chosen.current = name; setTail(null); void read(); };
  const lines = tail && tail.name === current ? tail.lines : [];
  /* No log file yet (a checkout prints to its terminal): nothing to show, so the block stays away (rule 26);
     it keeps reading and appears once a log exists. */
  if (files && !current && !error) return null;
  return <Block label="Logs">
    {files && current && <>
      <Row label="Log" display={logLabel(current)} value={current} options={logOptions(files)} onChange={choose}/>
      <LogView label={`${logLabel(current)} log`} lines={lines}/>
      <Toolbar end={<Button variant="secondary" disabled={!lines.length} onClick={event => copy(lines.join("\n"), event.currentTarget)}>
        {copied === "done" ? "Copied" : copied === "failed" ? "Copy failed" : "Copy"}</Button>}>
        <Meta parts={[tail && `Changed ${new Date(tail.changedAt).toLocaleTimeString()}`, "Keys and passwords are hidden"]}/>
      </Toolbar>
    </>}
    {error && <Notice priority={40} title="The logs could not be read" actions={<Button variant="secondary" onClick={() => void read()}>Try again</Button>}>{error}</Notice>}
  </Block>;
}

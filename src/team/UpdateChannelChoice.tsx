// Developer Mode only (navigation.settings.updateChannel): Stable or Beta updates for the installed desktop app.
// Drawn only where the shell updates itself (platform.update.channel() says available); in a browser, a portable
// folder or a checkout nothing shows (design system rule 26). The shell keeps the choice (desktop/updates.mjs).
import {useEffect, useState} from "react";
import {Row} from "../ds";
import {ProblemCard} from "../ds/problem-card";
import {platform, type Platform, type UpdateChannel, type UpdateChannelState} from "../platform/bridge";

const CHANNELS: Array<{value: UpdateChannel; label: string; note: string}> = [
  {value: "stable", label: "Stable", note: "Finished versions only"},
  {value: "beta", label: "Beta", note: "New versions sooner, while they are still being tested"},
];

export function UpdateChannelChoice({updates = platform.update}: {updates?: Pick<Platform["update"], "channel" | "setChannel">}) {
  const [state, setState] = useState<UpdateChannelState | null>(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<{channel: UpdateChannel; raw: string}>();
  useEffect(() => {
    let live = true;
    updates.channel().then(next => { if (live) setState(next); }).catch(() => undefined);
    return () => { live = false; };
  }, [updates]);
  if (!state?.available) return null;
  async function choose(channel: UpdateChannel) {
    setBusy(true); setRefused(undefined);
    try { setState(await updates.setChannel(channel)); } catch (cause) { setRefused({channel, raw: (cause as Error).message}); } finally { setBusy(false); }
  }
  return <><Row label="Updates" display={CHANNELS.find(item => item.value === state.channel)?.label} value={state.channel}
    options={CHANNELS} onChange={channel => void choose(channel)} disabled={busy}/>
    {refused && <ProblemCard title="The update choice was not saved" text="Updates stay as they were." details={refused.raw} action={{label: "Try again", onClick: () => choose(refused.channel)}}/>}</>;
}

import {useCallback, useEffect, useState} from "react";
import {Button, LinkButton, SiteHistory, StatusText} from "../ds";
import {
  archiveChannel, CHECKSUMS, desktopFiles, GITHUB_URL, releaseAsset,
  type Archive, type ArchiveEntry, type DownloadStatus,
} from "../desktop-release";

const endpoint = "/api/v1/desktop-releases";

export function useReleaseData<T>(url: string, enabled: boolean) {
  const [data, setData] = useState<T>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const reveal = useCallback(() => setAttempt(n => n || 1), []);
  const retry = () => setAttempt(n => n + 1);
  useEffect(() => {
    if (!enabled && !attempt) return;
    const request = new AbortController();
    const timer = setTimeout(() => request.abort(), 10_000);
    let active = true;
    setFailed(false);
    fetch(url, {signal: request.signal}).then(async response => {
      if (!response.ok) throw new Error("Release unavailable");
      const value = await response.json();
      if (active) setData(value);
    }).catch(() => { if (active) setFailed(true); })
      .finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); request.abort(); };
  }, [attempt, enabled, url]);
  return {data, failed, reveal, retry};
}

export function validDesktop(status?: DownloadStatus) {
  const release = status?.release;
  return release && typeof release.tag === "string" && archiveChannel(release.tag) === "stable" &&
    Object.keys(desktopFiles(release.tag)).every(key => {
      const bytes = release.sizes?.[key as keyof typeof release.sizes];
      return Number.isSafeInteger(bytes) && bytes > 0;
    }) ? release : null;
}

function Version({entry}: {entry: ArchiveEntry}) {
  const {tag, date} = entry;
  const installers = entry.installers && archiveChannel(tag) === "stable";
  const {data, failed, reveal, retry} = useReleaseData<DownloadStatus>(endpoint + "/" + tag, false);
  const files = validDesktop(data)?.tag === tag ? desktopFiles(tag) : null;
  return <SiteHistory title={tag} date={date} onReveal={installers ? reveal : undefined}>
    {installers && (files ? <>
      <LinkButton variant="surface" href={releaseAsset(tag, files.windows)}>Windows x64 EXE</LinkButton>
      <LinkButton href={releaseAsset(tag, files.windowsPortable)}>Windows portable</LinkButton>
      <LinkButton variant="surface" href={releaseAsset(tag, files.mac)}>Mac Apple silicon DMG</LinkButton>
      <LinkButton href={releaseAsset(tag, files.macPortable)}>Mac portable</LinkButton>
      <LinkButton href={releaseAsset(tag, CHECKSUMS)}>Checksums</LinkButton>
    </> : failed || data ? <Button onClick={retry}>Retry installer check</Button>
      : <StatusText>Checking installers…</StatusText>)}
    <LinkButton href={`${GITHUB_URL}/archive/refs/tags/${tag}.zip`}>Source ZIP</LinkButton>
    <LinkButton href={`${GITHUB_URL}/releases/tag/${tag}`} target="_blank" rel="noreferrer">
      {installers ? "Release notes" : "Notes and files"}
    </LinkButton>
  </SiteHistory>;
}

export function ReleaseHistory({current}: {current?: string}) {
  const {data, failed, reveal, retry} = useReleaseData<Archive & {stale: boolean}>(endpoint, false);
  const entries = Array.isArray(data?.entries) ? data.entries.filter(entry =>
    typeof entry?.tag === "string" && entry.tag !== current && archiveChannel(entry.tag) &&
    typeof entry.date === "string" && Number.isFinite(Date.parse(entry.date))) : null;
  const group = (channel: string) => entries?.filter(row => archiveChannel(row.tag) === channel)
    .map(row => <Version key={row.tag} entry={row}/>);
  const experimental = group("experimental");
  return <SiteHistory title="Previous versions" onReveal={reveal}>
    {entries ? <>
      {data?.stale && <StatusText>Showing the last available list.</StatusText>}
      {!entries.length && <StatusText>No earlier releases found.</StatusText>}
      {group("stable")}
      {!!experimental?.length && <SiteHistory title="Experimental builds">{experimental}</SiteHistory>}
      {data?.more && <LinkButton href={GITHUB_URL + "/releases"}>Older releases on GitHub</LinkButton>}
    </> : failed || data ? <Button onClick={retry}>Retry previous versions</Button>
      : <StatusText>Loading releases…</StatusText>}
  </SiteHistory>;
}

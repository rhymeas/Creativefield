import {useState} from "react";
import {Download, Share2} from "lucide-react";
import {Button, LinkButton, SiteFiles, SiteHero, SiteHistory, SitePoints, SiteSection, SiteText, useCopy, type SiteFile} from "../ds";
import {CHECKSUMS, GITHUB_URL, GITHUB_ZIP, STORY_SKILL_ZIP, desktopFiles, releaseAsset, type DownloadStatus} from "../desktop-release";
import {countDownload, countReleasesPage, DESKTOP_ONLY, heroDownload, MAC_UNTESTED, megabytes, RELEASES_URL, type VisitorSystem} from "./download-choice";
import {ReleaseHistory, validDesktop} from "./ReleaseHistory";

/* #home/download, loaded when it is opened: the installer for the visitor's computer, what the computer needs, what happens after the download,
   and every file and older version folded below. The sizes under "Will it work on my computer?" follow
   engine/model-catalog.json (graphics memory per tier). */

const NAMES = {windows: "Windows", mac: "Mac"} as const;
const openFile = {
  windows: "Double-click the downloaded file. Windows may show a blue warning, because the installer is not signed yet. Choose More info, then Run anyway.",
  mac: "Open the downloaded file and drag CreativeField to Applications. If macOS blocks it, open System Settings, Privacy & Security, and choose Open Anyway.",
};

/** Sends the page on to the computer: the system's share sheet, or the address on the clipboard. */
function SharePage() {
  const [copied, copy] = useCopy();
  const share = () => {
    if (navigator.share) void navigator.share({title: "CreativeField", url: location.href}).catch(() => {});
    else copy(location.href);
  };
  return <Button variant="brand" onClick={share}><Share2 size={14}/>{copied === "done" ? "Link copied" : copied === "failed" ? "Copy the address from the bar above" : "Share this page"}</Button>;
}

export function DownloadPage({status, failed = false, system, studio, studioLabel}: {status?: DownloadStatus; failed?: boolean; system: VisitorSystem; /** The browser version, offered where the app cannot run. */ studio: string; studioLabel: string}) {
  const release = validDesktop(status);
  const [chosen, setChosen] = useState<"windows" | "mac">(system === "mac" ? "mac" : "windows");
  const [started, setStarted] = useState(false);
  const computer = system === "windows" || system === "mac";
  const other = chosen === "mac" ? "windows" : "mac";
  const get = heroDownload(chosen, status, failed);
  const count = (key: "windows" | "mac") => () => countDownload(key, release?.tag);
  const version = release && `${status?.stale ? "Last checked version" : "Version"} ${release.tag.slice(1)}`;

  const files: SiteFile[] = [];
  if (release) {
    const names = desktopFiles(release.tag);
    for (const key of [chosen, other] as const) {
      const portable = `${key}Portable` as const;
      files.push(
        {label: `Download for ${NAMES[key]}`, note: megabytes(release.sizes[key]), href: releaseAsset(release.tag, names[key]), onClick: count(key)},
        {label: `${NAMES[key]} without installing (ZIP)`, note: megabytes(release.sizes[portable]), href: releaseAsset(release.tag, names[portable]), onClick: count(key)});
    }
  } else files.push(
    {label: "Open the download page", note: "GitHub", href: `${RELEASES_URL}/latest`, external: true},
    {label: "All versions", note: "GitHub", href: RELEASES_URL, external: true});
  files.push(
    release ? {label: "Source code", note: "ZIP", href: `${GITHUB_URL}/archive/refs/tags/${release.tag}.zip`} : {label: "Development source", note: "ZIP", href: GITHUB_ZIP},
    {label: "Writing guide for film shots", note: "ZIP", href: STORY_SKILL_ZIP, download: true});
  if (release) files.push(
    {label: "Checksums, to test a file", note: "Text", href: releaseAsset(release.tag, CHECKSUMS)},
    {label: "What is new", href: `${RELEASES_URL}/tag/${release.tag}`, external: true});

  return <>
    <SiteHero low poster="/examples/landing/pier.webp" caption="Heist · made in Film Studio"
      title={computer ? `CreativeField for ${NAMES[chosen]}.` : system === "linux" ? "CreativeField runs on Windows and Mac." : "CreativeField runs on a computer."}
      text={!computer ? (system === "linux" ? DESKTOP_ONLY : "Send this page to your computer and open it there.")
        : started ? "Your download has started. When it is done, open the file."
        : chosen === "mac" ? `Free. ${MAC_UNTESTED}` : "Free, with every tool. The app sets itself up."}
      actions={computer
        ? <LinkButton variant={started ? "surface" : "accent"} href={get.href} {...(get.page ? {target: "_blank", rel: "noreferrer"} : {})}
          onClick={() => { if (get.page) countReleasesPage(chosen); else { count(chosen)(); setStarted(true); } }}>
          <Download size={14}/>{started ? "Start it again" : get.label}
        </LinkButton>
        : <><SharePage/><LinkButton variant="surface" href={studio}>{studioLabel}</LinkButton></>}
      facts={!computer ? (system === "linux" ? "There is no Linux app yet." : "The app runs on Windows and Mac computers.")
        : release ? <>{version}, {megabytes(release.sizes[chosen])}{chosen === "mac" ? ", for Apple silicon (M1 or newer)" : ""}. Not your computer?{" "}
          <Button variant="ghost" onClick={() => { setChosen(other); setStarted(false); }}>{NAMES[other]}</Button></>
        : get.facts}/>

    <SiteSection title="Will it work on my computer?" text="These numbers are for Windows. To see your graphics card, press Ctrl, Shift and Esc together, choose Performance, then GPU.">
      <SitePoints items={[
        {title: "Graphics card", text: "NVIDIA with 8 GB of graphics memory for pictures, 16 GB or more for video. Without one, the app can use the cloud with your own Comfy key."},
        {title: "Memory", text: "16 GB for pictures, 32 GB or more for video."},
        {title: "Free disk space", text: "About 30 GB for pictures, about 100 GB with video. The models are large files, and the app shows the exact size before it downloads."},
      ]}/>
    </SiteSection>

    <SiteSection title="What happens next.">
      <SitePoints numbered items={[
        {title: "Open the file", text: openFile[chosen]},
        {title: "Let it set itself up", text: "CreativeField looks at your computer, says what will run there and installs what it needs. The first time takes 10 to 30 minutes, then the models download."},
        {title: "Choose what to make", text: "Pick pictures or video. The app downloads the models for it, then you type what you want to see."},
      ]}/>
    </SiteSection>

    <SiteSection id="files">
      <SiteHistory title="Already have CreativeField?">
        <SiteText>The installed Windows app gets new versions by itself: close it and open it again. A version used without installing, or the Mac app, is replaced by downloading the new one.</SiteText>
      </SiteHistory>
      <SiteHistory title="All files"><SiteFiles files={files}/></SiteHistory>
      <ReleaseHistory current={release?.tag}/>
    </SiteSection>
  </>;
}

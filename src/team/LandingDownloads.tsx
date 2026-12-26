import {Download} from "lucide-react";
import {LinkButton, SiteSection, SiteCards, SiteCard, SiteImage, SitePoints} from "../ds";
import {CHECKSUMS, GITHUB_URL, GITHUB_ZIP, STORY_SKILL_ZIP, desktopFiles, releaseAsset, type DownloadStatus} from "../desktop-release";
import {countDownload, megabytes, RELEASES_URL, type VisitorSystem} from "./download-choice";
import {ReleaseHistory, validDesktop} from "./ReleaseHistory";

/* #home/download: the installers, what happens after the download, what the computer needs, and older versions last.
   The sizes under "What your computer needs" follow engine/model-catalog.json (graphics memory per tier) and the size of
   its starter downloads: 14 to 31 GB for pictures, about 80 GB together with video (2026-12-22). */

const openFile = {
  windows: "Double-click the downloaded file. Windows may show a blue warning, because the installer is not signed yet. Choose More info, then Run anyway.",
  mac: "Open the downloaded file and drag CreativeField to Applications. If macOS blocks it, open System Settings, Privacy & Security, and choose Open Anyway.",
};

/** Browser or computer: the one difference, in two short columns. */
export function TwoWays({open, label}: {/** Where the studio button leads. */ open: string; label: string}) {
  return <SiteSection id="ways" title="On your computer, or in the browser." text="The same studio, free both ways. The difference is where your pictures and videos are made.">
    <SitePoints items={[
      {title: "The app on your computer", text: "Has every tool. Pictures, video and 3D are made on your own graphics card, so nothing is charged per picture. It needs a good graphics card and room for large files.",
        action: <LinkButton href="#home/download">See the download</LinkButton>},
      {title: "The browser version", text: "Nothing to install, works on a phone too. Edit pictures, plan a film and look around for free. To make new pictures and videos you add your own Comfy key, and Comfy charges your account.",
        action: <LinkButton href={open}>{label}</LinkButton>},
    ]}/>
  </SiteSection>;
}

export function DownloadSection({status, system}: {status?: DownloadStatus; system: VisitorSystem}) {
  const release = validDesktop(status);
  const files = release && desktopFiles(release.tag);
  const macFirst = system === "mac";
  const platforms = [
    {key: "windows", title: "Windows", image: "coast-road", text: "For Windows 10 and 11 (64-bit) with an NVIDIA graphics card."},
    {key: "mac", title: "Mac with Apple silicon", image: "binoculars", text: "For M1 or newer. Making pictures and video on the Mac itself is not tested yet."},
  ] as const;

  return <SiteSection id="download" title="Download CreativeField."
    eyebrow={release ? `${status?.stale ? "Last checked version" : "Latest version"} ${release.tag.slice(1)}` : "For Windows and Mac"}
    text={release
      ? "Free and complete. The AI models are downloaded later, inside the app, when you choose them."
      : "The installers are on our GitHub page. Choose the newest version there."}
    action={release
      ? <LinkButton href={`${RELEASES_URL}/tag/${release.tag}`} target="_blank" rel="noreferrer">What is new</LinkButton>
      : <>
        <LinkButton variant="accent" href={`${RELEASES_URL}/latest`} target="_blank" rel="noreferrer">Open the download page</LinkButton>
        <LinkButton href={RELEASES_URL} target="_blank" rel="noreferrer">All versions</LinkButton>
      </>}>
    <SiteCards alignActions>
      {(macFirst ? [...platforms].reverse() : platforms).map(({key, title, image, text}) => {
        const portable = `${key}Portable` as const, name = key === "mac" ? "Mac" : "Windows";
        return <SiteCard key={key} title={title} text={text}
          media={<SiteImage src={`/examples/landing/${image}.webp`}/>}
          action={release && files && <>
            <LinkButton variant={(key === "mac") === macFirst ? "accent" : "surface"} href={releaseAsset(release.tag, files[key])} onClick={() => countDownload(key, release.tag)}>
              <Download size={14}/>Download for {name} · {megabytes(release.sizes[key])}
            </LinkButton>
            <LinkButton href={releaseAsset(release.tag, files[portable])} onClick={() => countDownload(key, release.tag)}
              aria-label={`Without installing (ZIP) for ${name}, ${megabytes(release.sizes[portable])}`}>
              Without installing (ZIP) · {megabytes(release.sizes[portable])}
            </LinkButton>
          </>}/>;
      })}
      <SiteCard media={<SiteImage src="/examples/landing/seagull.webp"/>}
        title="Source and extras"
        text="The code behind the studio, and a writing guide that helps an AI assistant plan your shots."
        action={<>
          <LinkButton href={release ? `${GITHUB_URL}/archive/refs/tags/${release.tag}.zip` : GITHUB_ZIP}>
            {release ? "Source code" : "Development source"}
          </LinkButton>
          <LinkButton href={STORY_SKILL_ZIP} download>Writing guide</LinkButton>
        </>}/>
    </SiteCards>
    <SitePoints numbered label="After the download" items={[
      {title: "Open the file", text: openFile[macFirst ? "mac" : "windows"]},
      {title: "Let it set itself up", text: "CreativeField looks at your computer, says what will run there and installs what it needs. The first time takes about 30 minutes."},
      {title: "Choose what to make", text: "Pick pictures or video. The app downloads the models for it, then you type what you want to see."},
    ]}/>
    <SitePoints label="What your computer needs" items={[
      {title: "Graphics card", text: "NVIDIA with 8 GB of graphics memory for pictures, 16 GB or more for video. Without one, the app can use the cloud with your own Comfy key."},
      {title: "Memory", text: "16 GB for pictures, 32 GB or more for video."},
      {title: "Free disk space", text: "About 50 GB for pictures, about 100 GB with video. The models are large files."},
    ]}/>
    <ReleaseHistory current={release?.tag}/>
    {release && <LinkButton variant="ghost" href={releaseAsset(release.tag, CHECKSUMS)}>Checksums</LinkButton>}
  </SiteSection>;
}

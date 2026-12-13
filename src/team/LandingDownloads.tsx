import {useRef} from "react";
import {Download} from "lucide-react";
import {LinkButton, SiteSection, SiteCards, SiteCard, SiteImage, useNearScreen} from "../ds";
import {CHECKSUMS, GITHUB_URL, desktopFiles, releaseAsset, type DownloadStatus} from "../desktop-release";
import {ReleaseHistory, useReleaseData, validDesktop} from "./ReleaseHistory";
import {GITHUB_ZIP, STORY_SKILL_ZIP} from "../desktop-release";

const megabytes = (bytes: number) => Math.round(bytes / 1e6) + " MB";
const releases = `${GITHUB_URL}/releases`;

export function LandingDownloads() {
  const section = useRef<HTMLElement>(null);
  const near = useNearScreen(section, "800px");
  const {data: status} = useReleaseData<DownloadStatus>("/api/v1/desktop-release", near);
  const macFirst = typeof navigator !== "undefined" && /Macintosh/.test(navigator.userAgent);
  return <DownloadSection status={status} macFirst={macFirst} sectionRef={section}/>;
}

export function DownloadSection({status, macFirst, sectionRef}: {
  status?: DownloadStatus;
  macFirst: boolean;
  sectionRef?: React.Ref<HTMLElement>;
}) {
  const release = validDesktop(status);
  const files = release && desktopFiles(release.tag);
  const platforms = [
    {key: "windows", title: "Windows x64", format: "EXE", image: "coast-road",
      text: "Install CreativeField on your PC. Local rendering requires a compatible NVIDIA GPU."},
    {key: "mac", title: "Mac with Apple silicon", format: "DMG", image: "binoculars",
      text: "Drag CreativeField to Applications. Local rendering on Apple silicon is unverified."},
  ] as const;

  return <SiteSection id="download" sectionRef={sectionRef} title="Take it home."
    eyebrow={release ? `${status?.stale ? "Last checked" : "Desktop"} · ${release.tag}` : "Desktop"}
    text={release
      ? "Choose the installer for your computer or unpack a portable ZIP. Models download separately."
      : "Find Windows and Mac installers, portable ZIPs and checksums on GitHub."}
    action={<>
      <LinkButton href={releases} target="_blank" rel="noreferrer">All releases</LinkButton>
      {release && <>
        <LinkButton href={`${releases}/tag/${release.tag}`} target="_blank" rel="noreferrer">Release notes</LinkButton>
        <LinkButton href={releaseAsset(release.tag, CHECKSUMS)}>Checksums</LinkButton>
      </>}
    </>}>
    <SiteCards alignActions>
      {(macFirst ? [...platforms].reverse() : platforms).map(({key, title, format, image, text}) => {
        const portable = `${key}Portable` as const;
        return <SiteCard key={key} title={title} text={text}
          media={<SiteImage src={`/examples/landing/${image}.webp`}/>}
          action={release && files && <>
            <LinkButton variant="surface" href={releaseAsset(release.tag, files[key])}
              aria-label={`${format} · ${megabytes(release.sizes[key])} for ${title}`}>
              <Download size={14}/>{format} · {megabytes(release.sizes[key])}
            </LinkButton>
            <LinkButton href={releaseAsset(release.tag, files[portable])}
              aria-label={`Portable ZIP · ${megabytes(release.sizes[portable])} for ${title}`}>
              Portable ZIP · {megabytes(release.sizes[portable])}
            </LinkButton>
          </>}/>;
      })}
      <SiteCard media={<SiteImage src="/examples/landing/seagull.webp"/>}
        title="Source and extras"
        text="Explore the code and workflows, or plan your shots with the cinematic narrative skill."
        action={<>
          <LinkButton href={release ? `${GITHUB_URL}/archive/refs/tags/${release.tag}.zip` : GITHUB_ZIP}>
            {release ? "Source ZIP" : "Development source"}
          </LinkButton>
          <LinkButton href={STORY_SKILL_ZIP} download>Download skill</LinkButton>
        </>}/>
    </SiteCards>
    <ReleaseHistory current={release?.tag}/>
  </SiteSection>;
}

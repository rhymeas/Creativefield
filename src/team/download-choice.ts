import {desktopFiles, GITHUB_URL, releaseAsset, type DownloadStatus} from "../desktop-release";
import {validDesktop} from "./ReleaseHistory";
import {countEvent} from "./telemetry";

/** What the visitor sits in front of; it decides which download leads. */
export type VisitorSystem = "windows" | "mac" | "linux" | "phone";

/** An iPad calls itself a Mac, so touch tells them apart. */
export function visitorSystem(agent: string, touchPoints = 0): VisitorSystem {
  if (/Android|iPhone|iPad|iPod/.test(agent) || /Macintosh/.test(agent) && touchPoints > 1) return "phone";
  if (/Macintosh/.test(agent)) return "mac";
  return /Linux|X11|CrOS/.test(agent) ? "linux" : "windows";
}
export const thisSystem = (): VisitorSystem =>
  typeof navigator === "undefined" ? "windows" : visitorSystem(navigator.userAgent, navigator.maxTouchPoints);

/** One download, as an anonymous total: system and version, nothing about the person. */
export const countDownload = (system: "windows" | "mac" | "source", tag?: string) => { if (tag) countEvent("download_click", `${system}-${tag.slice(1)}`); };
/** A download button that led to GitHub's releases page, because no file was verified to link to. */
export const countReleasesPage = (system: "windows" | "mac") => countEvent("download_click", `${system}-fallback`);

export const RELEASES_URL = `${GITHUB_URL}/releases`;
export const megabytes = (bytes: number) => Math.round(bytes / 1e6) + " MB";

export type HeroDownload = {
  /** Which way leads: the app, or the browser version where the app cannot run. */
  lead: "app" | "browser";
  label: string;
  href: string;
  /** Leaves for GitHub instead of starting the download. */
  page: boolean;
  /** One line under the buttons: version and size, or why there is none. */
  facts: string;
};

/** The first download button. States: checking -> ready | unavailable, per system. A direct file link appears only for a
    release the server has verified; every other state leads to the releases page, so the button always works. */
/** What making things on your own computer needs, and the way around it; one wording for the whole website. */
export const GRAPHICS_NEED = "needs an NVIDIA graphics card or the cloud with your own Comfy key";
export const MAC_UNTESTED = "Making pictures and video on the Mac itself is not tested yet.";
export const DESKTOP_ONLY = "Open this page on a Windows or Mac computer.";

export function heroDownload(system: VisitorSystem, status: DownloadStatus | undefined, failed = false): HeroDownload {
  if (system === "phone" || system === "linux") return {
    lead: "browser", label: "Get the app", href: "#home/download", page: false,
    facts: system === "phone" ? "The app runs on Windows and Mac computers. Here you can use the browser version."
      : "There is no Linux app yet. Here you can use the browser version.",
  };
  const label = system === "mac" ? "Download for Mac" : "Download for Windows";
  const release = validDesktop(status);
  if (release) return {
    lead: "app", label, href: releaseAsset(release.tag, desktopFiles(release.tag)[system]), page: false,
    facts: `Version ${release.tag.slice(1)} · ${megabytes(release.sizes[system])} · ${system === "mac" ? "for Apple silicon (M1 or newer)" : "free"}`,
  };
  return {
    lead: "app", label, href: `${RELEASES_URL}/latest`, page: true,
    facts: failed || status ? "Opens the download page on GitHub." : "Checking the latest version…",
  };
}

/** Public release contract shared by the landing page and update service. */
export const REPO = "rhymeas/Creativefield";
export const GITHUB_URL = `https://github.com/${REPO}`;
export const STABLE_TAG = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
export const GITHUB_ZIP = `${GITHUB_URL}/archive/refs/heads/main.zip`;
export const STORY_SKILL_ZIP = "/downloads/cinematic-narrative-engine.zip";
export const CHECKSUMS = "SHA256SUMS.txt";
/** Test versions are called beta and nothing else: an installed "rc" or "nightly" is never offered the finished version
 *  on the Beta channel (electron-updater's GitHubProvider treats other names as channels of their own). */
export const PREVIEW_TAG = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)-beta(?:\.\d+)?$/;

export type ArchiveEntry = {tag: string; date: string; installers: boolean};
export type Archive = {entries: ArchiveEntry[]; more: boolean};

export function archiveChannel(tag: string) {
  if (/^v0\.0\.0(?:$|-)/.test(tag)) return null;
  if (STABLE_TAG.test(tag)) return "stable";
  return PREVIEW_TAG.test(tag) ? "experimental" : null;
}

export function desktopFiles(tag: string) {
  const version = tag.slice(1);
  return {
    windows: `CreativeField-Setup-${version}.exe`,
    windowsPortable: `CreativeField-${version}-win-x64-portable.zip`,
    mac: `CreativeField-${version}-arm64.dmg`,
    macPortable: `CreativeField-${version}-mac-arm64-portable.zip`,
    macUpdate: `CreativeField-${version}-arm64-mac.zip`,
  };
}

export const releaseAsset = (tag: string, filename: string) =>
  `${GITHUB_URL}/releases/download/${tag}/${filename}`;

export type DesktopRelease = {
  tag: string;
  sizes: Record<keyof ReturnType<typeof desktopFiles>, number>;
};
export type DownloadStatus = {
  release: DesktopRelease | null;
  stale: boolean;
};

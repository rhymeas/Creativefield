/** Public code and decorative media only. User-initiated navigation always works. */
type Connection = EventTarget & {saveData?: boolean; effectiveType?: string};
export const connection = () => typeof navigator === "undefined" ? undefined :
  (navigator as Navigator & {connection?: Connection}).connection;

export function conserveData(network = connection()) {
  return !!network?.saveData || ["slow-2g", "2g", "3g"].includes(network?.effectiveType ?? "");
}

export const homePoster = "/examples/landing/hero-reel.webp";

export function preloadPoster() {
  const link = document.createElement("link");
  link.rel = "preload";
  link.as = "image";
  link.href = homePoster;
  link.fetchPriority = "high";
  document.head.append(link);
}

/** Warm one content-hashed module. No evaluation, CSS changes, auth or API calls. */
export function hintStudio() {
  const url = document.querySelector<HTMLMetaElement>('meta[name="creativefield-studio"]')?.content;
  if (!url || !/^\/assets\/[\w.-]+\.js$/.test(url) || document.hidden ||
      !navigator.onLine || conserveData() || document.querySelector("link[data-studio-hint]")) return;
  const hint = document.createElement("link");
  if (!hint.relList.supports?.("modulepreload")) return;
  hint.rel = "modulepreload";
  hint.href = url;
  hint.fetchPriority = "low";
  hint.dataset.studioHint = "";
  hint.addEventListener("error", () => hint.remove(), {once:true});
  document.head.append(hint);
}

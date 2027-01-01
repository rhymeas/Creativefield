/* The complete list of what CreativeField counts. Browser and server share it, and nothing outside it is ever
   stored: a name that is not here, or a detail that does not fit its rule, is dropped. No rule accepts free text. */
export const AREAS = ["studio", "video", "image", "audio", "3d", "canvas", "library", "projects", "chat", "other"] as const;
export const RENDER_REASONS = ["no_worker", "no_credit", "missing_files", "out_of_memory", "timeout", "bad_input", "restarted", "daily_limit", "other"] as const;
export const INSTALL_STEPS = ["uv", "python", "source", "packages", "check", "start", "connect", "download"] as const;
export const INSTALL_ERRORS = ["network", "disk_full", "blocked", "checksum", "start_failed", "timeout", "other"] as const;

const none = /^$/, oneOf = (words: readonly string[]) => new RegExp(`^(${words.join("|")})$`);
/** Details per event. `from`: who may report it. Server events are counted by the hosted server itself and refused from outside. */
export const COUNTED = {
  landing_visit: {detail: none, from: ["browser"]},
  studio_opened: {detail: none, from: ["browser", "desktop"]},
  area_opened: {detail: oneOf(AREAS), from: ["browser", "desktop"]},
  /** System and version, for example "windows-0.6.0"; "windows-fallback" where the button led to the releases page. */
  download_click: {detail: /^(windows|mac|linux|source)-(fallback|\d{1,3}\.\d{1,3}(\.\d{1,3})?(-(alpha|beta|rc)\d{0,2})?)$/, from: ["browser"]},
  /** What somebody chose where a tool cannot run here. */
  run_choice: {detail: oneOf(["shown", "comfy_key", "get_app", "shared"]), from: ["browser"]},
  signup: {detail: oneOf(["email", "google", "github", "supabase"]), from: []},
  render_started: {detail: none, from: ["desktop"]},
  render_finished: {detail: none, from: ["desktop"]},
  render_canceled: {detail: none, from: ["desktop"]},
  render_failed: {detail: oneOf(RENDER_REASONS), from: ["desktop"]},
  install_step: {detail: new RegExp(`^(${INSTALL_STEPS.join("|")}):(ok|failed:(${INSTALL_ERRORS.join("|")}))$`), from: ["desktop"]},
} as const satisfies Record<string, {detail: RegExp; from: readonly ("browser" | "desktop")[]}>;

export type CountedEvent = keyof typeof COUNTED;
export const isCounted = (event: string, detail = ""): event is CountedEvent => Object.hasOwn(COUNTED, event) && COUNTED[event as CountedEvent].detail.test(detail);

/** For the setting and the privacy line; one text, so every place says the same. */
export const COUNTING_TEXT = "This site counts visits, opened areas, downloads, sign-ups and whether renders worked, as daily totals. No cookies, addresses, prompts or file names. Totals are deleted after 13 months. If your browser asks not to be tracked, your visits, clicks and opened areas are not counted.";
export const COUNTING_OFF_TEXT = "Counting is switched off on this site: visits, clicks, sign-ups and renders are not added to any total.";
export const HELP_IMPROVE_TEXT = "Once an hour, sends totals to creativefield.app: areas opened, whether renders worked, and how the installation went. Never prompts, files or your name. Switching it off deletes what was not sent yet.";

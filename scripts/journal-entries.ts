import {closeSync,openSync,readSync,statSync} from "node:fs";
import {join} from "node:path";
import {JOURNAL,type JournalPost} from "../src/team/journal";
import {workspaceGuides} from "../src/team/journal/workspace-list";
import {splitTitle,type BlogEntry,type TopicId} from "../src/team/journal/topics";
// @ts-expect-error Build tools are plain JavaScript.
import {episodes} from "./journal-films/episodes.mjs";

/* The blog list, worked out at build time from the posts themselves: topic, kind, a title without its
   repeated area, how long the film or the reading takes, and the cover (scripts/journal-films/covers.mjs). */

export const coverPath = (slug: string) => `/examples/journal/covers/${slug}.webp`;

/** Films of our own, told as stories. */
const FILM_STORIES = new Set(["the-last-crossing", "maya-heist", "miniature-film-set"]);
/** The area of older posts that do not name one themselves. */
const AREAS: Record<string, string> = {characters: "Characters", "film-studio": "Film Studio", "create-video": "Video", "film-studio-effects": "Film Studio", "local-image-model-bakeoff": "Image"};
const TOPIC_OF: Record<string, TopicId> = {
  Canvas: "canvas", "Fibo on Canvas": "canvas",
  Image: "image", FotoField: "image", Characters: "image", Scenes: "image", "Ad Studio": "image", "Remix Studio": "image", "Ideogram Slim": "image", "H3 Image Lite": "image",
  Video: "video", "Film Studio": "video", Storyboard: "video", Block: "video", Motion: "video", "Text to video": "video",
  Audio: "sound", "3D": "3d",
};

const guides = new Map((workspaceGuides as {slug: string; area: string; steps?: unknown[]}[]).map(guide => [guide.slug, guide]));
const notes = new Map((episodes as {slug: string; area: string; loops?: number}[]).map(note => [note.slug, note]));

/** Seconds of a film, read from its own header. */
export function filmSeconds(file: string): number | undefined {
  let handle: number;
  try { handle = openSync(file, "r"); } catch { return; }
  try {
    const size = statSync(file).size, head = Buffer.alloc(8);
    const find = (from: number, to: number, name: string): [number, number] | undefined => {
      for (let at = from; at + 8 <= to;) {
        readSync(handle, head, 0, 8, at);
        const length = head.readUInt32BE(0) || to - at;
        if (head.toString("latin1", 4, 8) === name) return [at + 8, at + length];
        if (length < 8) return;
        at += length;
      }
    };
    const movie = find(0, size, "moov"), header = movie && find(movie[0], movie[1], "mvhd");
    if (!header) return;
    const data = Buffer.alloc(32);
    readSync(handle, data, 0, 32, header[0]);
    return data[0] === 1 ? Number(data.readBigUInt64BE(24)) / data.readUInt32BE(20) : data.readUInt32BE(16) / data.readUInt32BE(12);
  } finally { closeSync(handle); }
}

const words = (value: unknown): number => typeof value === "string" ? (value.startsWith("/") || value.startsWith("#") ? 0 : value.split(/\s+/).filter(Boolean).length)
  : Array.isArray(value) ? value.reduce<number>((sum, item) => sum + words(item), 0)
  : value && typeof value === "object" ? Object.entries(value).reduce((sum, [key, item]) => sum + (key === "kind" || key === "alt" ? 0 : words(item)), 0) : 0;

const length = (seconds: number) => seconds < 90 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`;

/** A film guide says how long its film is; everything else how long it takes to read. */
function timeOf(post: JournalPost, guide: boolean): {time: string; film: boolean} {
  const lead = post.blocks.find(block => block.kind === "figure" && block.video);
  const seconds = guide && lead?.kind === "figure" ? filmSeconds(join("public", lead.video!)) : undefined;
  return seconds ? {time: length(seconds), film: true}
    : {time: `${Math.max(1, Math.round((words(post.lead) + words(post.blocks)) / 200))} min read`, film: false};
}

export function blogEntry(post: JournalPost): BlogEntry {
  const guide = guides.get(post.slug), note = notes.get(post.slug);
  const area = post.area ?? guide?.area ?? note?.area ?? AREAS[post.slug];
  const format: BlogEntry["format"] = post.kind === "Release notes" ? "note" : FILM_STORIES.has(post.slug) ? "story" : post.kind === "Case study" ? "test" : "guide";
  const topic: TopicId = format === "note" ? "releases" : format === "story" ? "films" : TOPIC_OF[area ?? ""] ?? "studio";
  const {tool: prefix, title} = splitTitle(post.title), {time, film} = timeOf(post, format === "guide");
  const label = format === "note" ? "Release notes" : post.kind === "Work in progress" ? "Work in progress"
    : format === "story" ? "Story" : format === "test" ? "Test" : film ? "Film guide" : "Guide";
  const name = prefix ?? (format === "note" || format === "story" ? undefined : area);
  // Guides and notes with their own recorded films keep their first frame; every other post has a chosen cover.
  const studio = Boolean(guide?.steps) || note?.loops !== undefined;
  return {slug: post.slug, title, tool: name && name.toLowerCase() !== topic ? name : undefined, lead: post.lead, topic, format, label,
    date: post.date, time, cover: studio ? post.thumb : coverPath(post.slug), ...(post.loop ? {loop: post.loop} : {})};
}

export const blogEntries = (): BlogEntry[] => JOURNAL.map(blogEntry);

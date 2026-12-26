/* The blog's topics (#home/journal, DS rule 78) and the shape of one list entry. No post data lives here: the
   build fills the entries (scripts/journal-entries.ts), so the first screen never loads the article bodies. */

export const TOPICS = [
  {id: "canvas", tab: "Canvas", title: "Canvas", text: "Work with pictures side by side on one board: change them, compare them, keep the good one."},
  {id: "image", tab: "Image", title: "Image", text: "Make and repair still pictures: cut-outs, layers, light, characters and upscaling."},
  {id: "video", tab: "Video", title: "Video", text: "Make short clips and films, from the first shot to the finished cut."},
  {id: "films", tab: "Films", title: "How our films were made", text: "What we tried, what worked and what did not on films we made ourselves."},
  {id: "sound", tab: "Sound", title: "Sound", text: "Voices, sound effects and the mix under a clip."},
  {id: "3d", tab: "3D", title: "3D", text: "Turn a picture or a few words into a model you can turn and texture."},
  {id: "studio", tab: "Studio", title: "Studio", text: "Find your way around: projects, the library, models and how the studio works."},
  {id: "releases", tab: "Release notes", title: "Release notes", text: "What is new in CreativeField, newest first."},
] as const;

export type TopicId = (typeof TOPICS)[number]["id"];

export const topicById = (id: string) => TOPICS.find(topic => topic.id === id);

export type BlogEntry = {
  slug: string;
  /** Without the part of the studio in front of it; that part is `tool`. */
  title: string;
  /** The part of the studio it is about, when that says more than the topic. */
  tool?: string;
  lead: string;
  topic: TopicId;
  /** A how-to, a film story, release notes or a test: each has its own shape in the list. */
  format: "guide" | "story" | "note" | "test";
  /** What to expect, as written on the entry. */
  label: string;
  date: string;
  /** Read from the real film or counted from the words. */
  time: string;
  /** A picture without words. */
  cover: string;
  loop?: string;
};

/** "Canvas · A chair in three finishes" is shown as "A chair in three finishes" under its topic. */
export function splitTitle(title: string): {tool?: string; title: string} {
  const at = title.indexOf(" · ");
  return at < 0 ? {title} : {tool: title.slice(0, at), title: title.slice(at + 3)};
}

export const newestFirst = (entries: readonly BlogEntry[]) =>
  entries.map((entry, order) => ({entry, order, day: Date.parse(entry.date)}))
    .sort((a, b) => b.day - a.day || a.order - b.order).map(item => item.entry);

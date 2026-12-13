import {JOURNAL_MEDIA,type JournalPost} from "../types";

type Note = Omit<JournalPost,"thumb"|"date"|"state"> & {alt:string; caption:string};

/** One set of controls, media paths and preview labels across the series. */
export function fieldNote({alt,caption,...note}:Note):JournalPost{
  const film = `${JOURNAL_MEDIA}/field-notes/${note.slug}`;
  const thumb = film + "-thumb.webp";
  return {
    ...note, date:"12 December 2026", thumb,
    ...(note.kind==="Work in progress"?{state:note.kind}:{}),
    blocks:[
      {kind:"figure",wide:true,src:film+".webp",video:film+".mp4",film:true,alt,caption},
      ...note.blocks,
    ],
  };
}

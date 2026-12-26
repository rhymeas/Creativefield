import {JOURNAL_MEDIA,type JournalPost} from "../types";

type Note = Omit<JournalPost,"thumb"|"date"|"state"|"loop"> & {alt:string; caption:string; /** Set once the film comes from the studio kit: this many loops to place with noteLoop. */ loops?:number; sound?:boolean};

/** One short silent loop of a note's own film, beside the words it belongs to. */
export const noteLoop=(slug:string,n:number,alt:string,caption?:string)=>
  ({kind:"figure" as const,src:`${JOURNAL_MEDIA}/field-notes/${slug}-${n}.webp`,video:`${JOURNAL_MEDIA}/field-notes/${slug}-${n}.mp4`,alt,...(caption?{caption}:{})});

/** One set of controls, media paths and preview labels across the series. */
export function fieldNote({alt,caption,loops,sound,...note}:Note):JournalPost{
  const film = `${JOURNAL_MEDIA}/field-notes/${note.slug}`;
  const thumb = film + "-thumb.webp";
  return {
    ...note, date:"12 December 2026", thumb,
    ...(note.kind==="Work in progress"?{state:note.kind}:{}),
    ...(loops?{loop:`${film}-${loops}.mp4`}:{}),
    blocks:[
      {kind:"figure",wide:true,src:film+".webp",video:film+".mp4",film:loops===undefined||sound,alt,caption,
        ...(loops===undefined?{}:{phone:{src:film+"-phone.webp",video:film+"-phone.mp4"}})},
      ...note.blocks,
    ],
  };
}

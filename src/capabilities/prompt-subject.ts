/* Which picture an edit prompt changes, so the result takes that picture's shape (user 2026-12-07,).
   "render @2 in the style of @1" with a square @1 drew the wide car into a square frame. Sending the car first fixed the
   frame but FLUX 3 Klein then zoomed in and cut the car off, with weaker style, on both test seeds. So the
   pictures keep their order and only the empty canvas the model draws on takes the subject's size (compile.ts).
   Reading the words: a picture named after "style of", "like", "from" … or followed by "style", "colours" … is a
   reference; a picture named after "into", "onto", "on", "to", "in" is where the change goes, so it is the subject;
   otherwise the first picture named. When the words do not say, picture 1 sets the frame as before. */

const MENTION=/(?<![A-Za-z0-9_])(?:@Image\s*|@)([1-4])\b/gi;
const OF_PICTURE=String.raw`\s+(?:the\s+\w+\s+(?:of|in)\s+)?$`;
const ASPECTS=String.raw`style|look|feel|vibe|aesthetic|colou?rs?|palette|materials?|textures?|finish|lighting|light|mood|pattern|logo|print|design(?: language)?`;
/** Words that make the picture named right after them a reference. */
const REFERENCE_BEFORE=new RegExp(String.raw`(?:\b(?:${ASPECTS})\s+(?:of|from|in)|\b(?:like|from|using|inspired by|as in|matching|match))${OF_PICTURE}`,"i");
/** "@1 style", "@1's colours": the picture is a reference ("look" and "feel" are left out: "make @2 look like @1"). */
const REFERENCE_AFTER=/^(?:'s)?\s+(?:style|aesthetic|colou?rs?|palette|materials?|textures?|finish|lighting|mood|vibe)\b/i;
/** "into @1", "on @1", "the sofa in @1": the picture the change goes into. */
const DESTINATION=new RegExp(String.raw`\b(?:into|onto|on|to|in|inside|over)${OF_PICTURE}`,"i");

/** The picture (0-based, in @n order) the prompt changes, or 0 when the words do not say. */
export function subjectIndex(prompt:string,count:number):number{
  let previous=0,first:number|undefined;
  for(const match of prompt.matchAll(MENTION)){
    const index=Number(match[1])-1,start=match.index??0,before=prompt.slice(previous,start),after=prompt.slice(start+match[0].length);
    previous=start+match[0].length;
    if(index<0||index>=count||REFERENCE_BEFORE.test(before)||REFERENCE_AFTER.test(after))continue;
    if(DESTINATION.test(before))return index;
    first??=index;
  }
  return first??0;
}

/** Models whose result frame follows the subject picture (their compiler sizes the canvas from it). */
export const FRAME_FOLLOWS_SUBJECT:ReadonlySet<string>=new Set(["flux2-klein-edit"]);
/** The picture (0-based) whose shape the result takes on this model. */
export const framePicture=(capabilityId:string|undefined,prompt:string,count:number)=>
  capabilityId&&FRAME_FOLLOWS_SUBJECT.has(capabilityId)?subjectIndex(prompt,count):0;

/* A bare motion word is too little for the video model: pi-H3 read "rotate" on a lamp as a slow push-in, while one plain
   sentence ("the lamp turns in place, the camera holds still") turned it (user 2026-12-07, A/B runs 918ea5df / 98f38173).
   The common short requests become that sentence for every surface (video-request.ts); anything else stays as written. */
const MOVES:Array<[RegExp,string]>=[
  [/^(rotate|rotating|rotation|spin|spinning|turn|turning|turn around|turntable|rotate it|spin it|turn it)$/,
    "The subject slowly turns in place, a smooth half turn so it swings round to face the other way, while the camera holds perfectly still. The background and the light stay the same."],
  [/^(orbit|circle|circle around|orbit around|camera orbit|360|orbit it)$/,
    "The camera slowly circles around the subject, keeping it centred in frame; the subject itself stays still."],
  [/^(zoom|zoom in|push in|dolly in|move in|closer)$/,"The camera slowly pushes in toward the subject."],
  [/^(zoom out|pull back|pull out|dolly out|move out)$/,"The camera slowly pulls back from the subject."],
  [/^(pan left)$/,"The camera pans slowly to the left."],
  [/^(pan right)$/,"The camera pans slowly to the right."],
  [/^(tilt up|crane up|rise|move up)$/,"The camera cranes slowly upward."],
  [/^(tilt down|crane down|move down)$/,"The camera cranes slowly downward."],
];

/** The prompt to send: a known one-to-three-word motion request written out as one shot sentence, else unchanged. */
export function motionWords(prompt:string):string{
  const key=prompt.trim().toLowerCase().replace(/[.!]+$/,"").replace(/[-_]/g," ").replace(/\s+/g," ");
  return MOVES.find(([pattern])=>pattern.test(key))?.[1]??prompt;
}

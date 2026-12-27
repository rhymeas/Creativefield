/* The upload names of pictures a screen cuts out of yours and finishes itself. A run that starts from one of them
 * delivers only that piece, so "Try again" on the server (server/retry-run.ts) refuses to repeat it on its own.
 * A new upload name belongs in one of these lists: test/screen-steps.test.ts reads the app's code and fails otherwise. */

/** A material drop's cut-outs (canvas/material-drop.ts); the screen that holds its recipe puts them back. */
export const DROP_PIECES=["drop-source","drop-mask"];
/** The picture editor's cut-outs and in-between pictures (FotoField). */
export const EDITOR_PIECES=[
  "remove-crop","remove-source","remove-mask","modify-source","modify-mask","harmonize-source","harmonize-mask",
  "fill-source","fill-mask","extend-source","extend-mask","precision-original","precision-mask",
  "upscale-source","upscale-tile","quick-upscale","select-source","cutout-source","objects-source",
  "decompose-src","decompose-object","decompose-hole","decompose-prefill","decompose-marked","decompose-named","decompose-complete",
];
/** Uploads that leave a whole result as it is: references, guides, ready pictures and saved copies. */
export const WHOLE_UPLOADS=[
  "annotation-guide","harmonize-element","character-reference-sheet","character-sheet-photo",
  "drop-guide","drop-part","drop-part-mask","drop-result",
];

const starts=(pieces:string[])=>new RegExp(`^(?:${pieces.join("|")})\\b`);
const DROP=starts(DROP_PIECES),EDITOR=starts(EDITOR_PIECES);
export const isDropPiece=(name:string)=>DROP.test(name);
export const isEditorPiece=(name:string)=>EDITOR.test(name);

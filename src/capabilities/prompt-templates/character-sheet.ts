/** The character-sheet template, the one source for every surface (user 2026-12-07; CONVE-2707 one pipeline).
 *  The text lives in scripts/h3-editor-cf/editor/cf-templates.js so the Film Studio editor, which only loads files
 *  beside it, draws from the same words as Canvas and Studio. Source: the user's "Character sheets for AI video". */
export {
  CHECKS, REAL_PERSON_RULE, SHEET_AVOID, SHEET_BACKDROP, SHEET_CAMERA, SHEET_HEAD, SHEET_LIGHT, SHEET_PANELS,
  characterSheet, checkPrompt, readCheck, sheetProblems,
} from "../../../scripts/h3-editor-cf/editor/cf-templates.js";
export type { CheckResult, SheetFields } from "../../../scripts/h3-editor-cf/editor/cf-templates.js";

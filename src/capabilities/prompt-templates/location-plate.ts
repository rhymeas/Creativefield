/** The location-plate template, the one source for every surface (user 2026-12-07; CONVE-2707 one pipeline).
 *  The text lives in scripts/h3-editor-cf/editor/cf-templates.js so the Film Studio editor, which only loads files
 *  beside it, draws from the same words as the app. Source: the user's "Location plates for AI video". */
export {
  CHECKS, PLATE_AVOID, PLATE_CAMERA, PLATE_LIGHT_RULE, PLATE_WEATHER, checkPrompt, locationPlate, plateProblems, readCheck,
} from "../../../scripts/h3-editor-cf/editor/cf-templates.js";
export type { CheckResult, PlateColour, PlateFields } from "../../../scripts/h3-editor-cf/editor/cf-templates.js";

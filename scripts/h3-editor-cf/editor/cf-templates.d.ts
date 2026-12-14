// Types for cf-templates.js, the one character-sheet and location-plate template (the app imports it through
// src/capabilities/prompt-templates/). Keep in step with the JavaScript.

export type SheetFields = {
  who?: string;
  wardrobe?: string;
  detail?: string;
  turn?: "left" | "right" | string; // another value (the template's "[left/right]") is written as given
  reference?: boolean;
  change?: string;
};
export type PlateColour = string | { colour: string; from?: string };
export type PlateFields = {
  place?: string;
  words?: string;
  height?: string;
  lens?: string;
  direction?: string;
  aperture?: string;
  actionZone?: string;
  lightSource?: string;
  lights?: string;
  dark?: string;
  colours?: { dominant?: PlateColour; secondary?: PlateColour; accent?: PlateColour | "wardrobe" };
  planes?: { foreground?: string; midground?: string; background?: string };
  wear?: string;
  mirrors?: string;
};
export type CheckKind = "person" | "location";
export type CheckResult = { checked: boolean; ok: boolean; problems: string[] };

export const SHEET_BACKDROP: string;
export const SHEET_HEAD: string;
export const SHEET_PANELS: readonly string[];
export const SHEET_LIGHT: string;
export const SHEET_CAMERA: string;
export const SHEET_AVOID: string;
export const REAL_PERSON_RULE: string;
export function characterSheet(input?: string | SheetFields): string;
export function sheetProblems(input?: string | SheetFields): string[];

export const PLATE_LIGHT_RULE: string;
export const PLATE_WEATHER: string;
export const PLATE_CAMERA: string;
export const PLATE_AVOID: string;
export function locationPlate(input?: string | PlateFields): string;
export function plateProblems(input?: string | PlateFields): string[];

export const CHECKS: Record<CheckKind, { system: string; questions: Record<string, [string, boolean]> }>;
export function checkPrompt(kind: string): string;
export function readCheck(kind: string, answer: unknown): CheckResult;

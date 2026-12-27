export type Area = {x: number; y: number; width: number; height: number};
export function placeWindow(input: {workAreas: Area[]; primary?: Area; bounds?: Area}): {bounds: Area; minimum: {width: number; height: number}};
export function pageZoom(width: number, height: number): number;
export function keepOnScreen(window: unknown, screen: unknown): void;

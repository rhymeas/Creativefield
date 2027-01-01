export function closeToOthers(folder: string): void;
export function addOurs(folder: string, run?: (...args: string[]) => unknown): void;
export function onlyOurs(folders: string[]): boolean;
export function ownedByUs(folder: string): boolean;
export function plainPath(home: string, target: string, name: string): string;

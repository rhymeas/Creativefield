/* Types for scripts/test-memory.mjs (the full-run memory preflight). */
export function memoryGate(options: { availableBytes: number; minFreeGb: number; ignore?: boolean }): { ok: boolean; message?: string };
export function freeIdleComfy(ports: readonly number[], request?: typeof fetch): Promise<Array<{ port: number; state: "freed" | "busy" | "not running"; jobs?: number }>>;
export function isFullRun(args: readonly string[]): boolean;
export function preflight(args: readonly string[], env?: NodeJS.ProcessEnv): Promise<{ ok: boolean; message?: string }>;

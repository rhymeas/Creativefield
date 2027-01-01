export function systemStats<R extends {status: number}>(base: string, get: (url: string) => Promise<R>): Promise<R>;

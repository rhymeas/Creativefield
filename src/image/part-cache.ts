/** Two-tier PartMap cache (in-memory LRU + persistent IndexedDB) + part stack lookup for Canvas <-> FotoField handoff. */
import type { PartMap } from "./part-map";
import {clearContours} from "./part-photo-store";
import {partMemory} from "./part-memory";

const MEM_CAP = 16;
const IDB_CAP = 32;
/* v3 (2026-12-14): the part finder keeps holes that show the surroundings open; maps kept before are read again. */
const DB_NAME = "cf-part-maps-v3";
const STORE_NAME = "maps";

const memory = new Map<string, PartMap>();

type StoredPartMap = {
  key: string;
  size: number;
  count: number;
  areas: number[];
  bits: Uint32Array;
  updatedAt: number;
};

function touchMemory(key: string, map: PartMap): void {
  const prior=memory.get(key);
  if (prior) {partMemory.forget(prior);memory.delete(key);}
  memory.set(key, map);
  partMemory.keep(map,map,()=>memory.delete(key));
  while (memory.size > MEM_CAP) {
    const oldest = memory.keys().next().value;
    if (oldest === undefined) break;
    partMemory.forget(memory.get(oldest)!);
    memory.delete(oldest);
  }
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
          store.createIndex("updatedAt", "updatedAt", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadPartMap(key: string): Promise<PartMap | undefined> {
  if (!key) return undefined;
  const mem = memory.get(key);
  if (mem) {
    touchMemory(key, mem);
    return mem;
  }
  const db = await openDb();
  if (!db) return undefined;
  try {
    const record = await new Promise<StoredPartMap | undefined>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result as StoredPartMap | undefined);
      req.onerror = () => resolve(undefined);
    });
    if (!record || !(record.bits instanceof Uint32Array)) return undefined;
    const map: PartMap = {
      size: record.size,
      bits: record.bits,
      count: record.count,
      areas: record.areas,
    };
    touchMemory(key, map);
    return map;
  } catch {
    return undefined;
  } finally {
    db.close();
  }
}

export async function savePartMap(key: string, map: PartMap): Promise<void> {
  // Photo layers are regenerated from the actual pixels. Persisting just
  // their coarse bits would lose the original alpha and poison the SAM cache.
  if (!key || !map.count || map.photo) return;
  const stripped: PartMap = { size: map.size, bits: map.bits, count: map.count, areas: map.areas };
  touchMemory(key, stripped);
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const entry: StoredPartMap = {
        key,
        size: stripped.size,
        count: stripped.count,
        areas: stripped.areas,
        bits: stripped.bits,
        updatedAt: Date.now(),
      };
      store.put(entry);
      // Read keys in age order. getAll() copied up to 32 full bitmaps
      // onto the UI thread every time a new image finished analysing.
      const keys = store.index("updatedAt").getAllKeys();
      keys.onsuccess = () => {
        for (const key of keys.result.slice(0, Math.max(0, keys.result.length - IDB_CAP))) store.delete(key);
      };
      tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
    });
  } catch {
    /* ignore IndexedDB quota or private-mode errors */
  } finally {
    db.close();
  }
}

export async function clearPartMapCache(): Promise<void> {
  for(const map of memory.values())partMemory.forget(map);
  memory.clear();
  await clearContours();
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* ignore */
  } finally {
    db.close();
  }
}

/** Extract UUID asset id from a workspace asset URL such as `/api/v1/workspaces/<ws>/assets/<uuid>/content`. */
export function assetIdFromUrl(src: string | undefined): string | undefined {
  if (!src) return undefined;
  const match = /\/assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$|\?)/i.exec(src);
  return match?.[1];
}

/** All overlapping region indices at pixel `(x, y)` ordered from smallest area (detail) to largest area (whole object). */
export function hitObjectStack(
  regions: ReadonlyArray<{ alpha: Uint8ClampedArray; area: number; coverageAt?: (index: number) => number }>,
  x: number,
  y: number,
  width: number,
  height: number,
): number[] {
  const px = Math.floor(x);
  const py = Math.floor(y);
  if (px < 0 || py < 0 || px >= width || py >= height) return [];
  const pixel = py * width + px;
  const hits: Array<{ index: number; area: number }> = [];
  for (let i = 0; i < regions.length; i++) {
    const region = regions[i];
    if ((region.coverageAt ? region.coverageAt(pixel) : region.alpha[pixel * 4 + 3]) > 127) {
      hits.push({ index: i, area: regions[i].area });
    }
  }
  hits.sort((a, b) => a.area - b.area || a.index - b.index);
  return hits.map((h) => h.index);
}

/** The part shown at `level` of a stack (smallest first), with the level clamped to the stack. Given the part shown
 *  so far (`shown`, -1 for none), a pointer that is not inside it starts again at the smallest. */
export function pickInStack(stack: number[], level: number, shown?: number): { level: number; index: number } {
  const start = shown !== undefined && (shown < 0 || !stack.includes(shown)) ? 0 : level;
  const clamped = Math.max(0, Math.min(stack.length - 1, start));
  return { level: Math.max(0, clamped), index: stack.length ? stack[clamped] : -1 };
}

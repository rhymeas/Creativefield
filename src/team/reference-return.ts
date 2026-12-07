/* Edit a reference in place: a reference slot opens its picture in FotoField, and the edited
   picture comes back into the same slot. One ticket per browser tab, kept in sessionStorage so it survives
   the screen change but never leaks into another tab.
   States: idle -> editing (ticket) -> applied (result) -> idle. "Back without changes" returns to idle. */

import type { IterationLayer } from "./canvas/iterations";

export type ReturnTicket = {
  slotKey: string;
  workspaceId: string;
  sourceAssetId: string;
  returnHash: string;
  createdAt: number;
  kind?: "reference" | "canvas";
  boardId?: string;
  itemId?: string;
  itemName?: string;
  /** Opened from a Canvas picture that has iterations: the chain as layers, bottom to top (canvas/iterations.ts). */
  layers?: IterationLayer[];
};
type ReturnResult = { slotKey: string; assetId: string; itemId?: string; mode?: "replace" | "copy" };

const TICKET = "cf-reference-return";
const RESULT = "cf-reference-return:result";
const FOCUS = "cf-canvas-focus";
const MAX_AGE_MS = 2 * 60 * 60 * 1000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const store = (): Store | undefined => { try { return sessionStorage; } catch { return undefined; } };
const read = <T>(s: Store | undefined, key: string): T | undefined => { try { const raw = s?.getItem(key); return raw ? JSON.parse(raw) as T : undefined; } catch { return undefined; } };

/** Edit pressed on a slot: remember where the edited picture goes. A new edit replaces an older ticket. */
export function beginReferenceEdit(ticket: Omit<ReturnTicket, "createdAt">, s: Store | undefined = store(), now = Date.now()): void {
  s?.setItem(TICKET, JSON.stringify({ ...ticket, createdAt: now }));
  s?.removeItem(RESULT);
}

/** Double-click or Edit on a Canvas board image: remember the board item so FotoField can return straight back. */
export function beginCanvasEdit(
  ticket: { workspaceId: string; boardId: string; itemId: string; itemName?: string; sourceAssetId: string; returnHash?: string; layers?: IterationLayer[] },
  s: Store | undefined = store(),
  now = Date.now(),
): void {
  s?.setItem(FOCUS, JSON.stringify({ boardId: ticket.boardId, itemId: ticket.itemId, createdAt: now }));
  beginReferenceEdit({
    slotKey: `canvas:${ticket.boardId}`,
    kind: "canvas",
    workspaceId: ticket.workspaceId,
    boardId: ticket.boardId,
    itemId: ticket.itemId,
    itemName: ticket.itemName,
    sourceAssetId: ticket.sourceAssetId,
    returnHash: ticket.returnHash ?? `canvas/${ticket.boardId}`,
    ...(ticket.layers?.length ? { layers: ticket.layers } : {}),
  }, s, now);
}

/** The ticket for the picture open in FotoField, or undefined when FotoField was opened some other way. */
export function referenceEditFor(workspaceId: string, assetId: string | undefined, s: Store | undefined = store(), now = Date.now()): ReturnTicket | undefined {
  const ticket = read<ReturnTicket>(s, TICKET);
  if (!ticket || !assetId) return undefined;
  if (now - ticket.createdAt > MAX_AGE_MS) { s?.removeItem(TICKET); return undefined; }
  return ticket.workspaceId === workspaceId && ticket.sourceAssetId === assetId ? ticket : undefined;
}

/** "Use in tool" or "Save & back to canvas": the edited picture waits for its slot/board item; the ticket is spent. */
export function finishReferenceEdit(ticket: ReturnTicket, assetId: string, s: Store | undefined = store(), mode: "replace" | "copy" = "replace"): void {
  const result: ReturnResult = {
    slotKey: ticket.slotKey,
    assetId,
    ...(ticket.itemId ? { itemId: ticket.itemId } : {}),
    ...(ticket.kind === "canvas" ? { mode } : {}),
  };
  s?.setItem(RESULT, JSON.stringify(result));
  s?.removeItem(TICKET);
}

/** "Back without changes": the slot keeps what it had. */
export function cancelReferenceEdit(s: Store | undefined = store()): void { s?.removeItem(TICKET); }

/** A slot takes its edited picture once; any other slot gets nothing. */
export function takeEditedReference(slotKey: string, s: Store | undefined = store()): string | undefined {
  const result = read<ReturnResult>(s, RESULT);
  if (!result || result.slotKey !== slotKey) return undefined;
  s?.removeItem(RESULT);
  return result.assetId;
}

/** A Canvas board takes its returned FotoField edit once, scoped to `boardId`. */
export function takeCanvasEdit(
  boardId: string,
  s: Store | undefined = store(),
): { itemId: string; assetId: string; mode: "replace" | "copy" } | undefined {
  const result = read<ReturnResult>(s, RESULT);
  if (!result || result.slotKey !== `canvas:${boardId}` || !result.itemId) return undefined;
  s?.removeItem(RESULT);
  return { itemId: result.itemId, assetId: result.assetId, mode: result.mode ?? "replace" };
}

/** Remembered Canvas item to zoom back into when returning from FotoField (whether saved or cancelled). */
/** Open a board on one of its items ("Open in Canvas" from a full view, media-place.ts): the board takes it when it opens. */
export function focusCanvasItem(boardId: string, itemId: string, s: Store | undefined = store(), now = Date.now()): void {
  s?.setItem(FOCUS, JSON.stringify({ boardId, itemId, createdAt: now }));
}

export function takeCanvasFocus(boardId: string, s: Store | undefined = store(), now = Date.now()): string | undefined {
  const focus = read<{ boardId: string; itemId: string; createdAt: number }>(s, FOCUS);
  if (!focus || focus.boardId !== boardId) return undefined;
  s?.removeItem(FOCUS);
  if (now - focus.createdAt > MAX_AGE_MS) return undefined;
  return focus.itemId;
}

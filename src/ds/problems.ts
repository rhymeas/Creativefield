export type ProblemEntry = { key: string; priority: number; consequence: boolean };

/** Keep distinct causes first. Consequences only stand alone when no cause is present. */
export function selectProblems(entries: ProblemEntry[]): number[] {
  const roots = entries.some(entry => !entry.consequence);
  const candidates = entries.map((entry, index) => ({ ...entry, index }))
    .filter(entry => !roots || !entry.consequence)
    .sort((a, b) => b.priority - a.priority || a.index - b.index);
  const seen = new Set<string>();
  return candidates.filter(entry => {
    const key = entry.key.trim().replace(/\s+/g, " ");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(entry => entry.index);
}

/** Which rows show, and the keys of the problems still listed. `closed` null is the Jobs list: every listed problem
 *  shows. Otherwise it is the floating card: one problem that was not closed, the `at`-th of them. */
export function arrangeProblems(entries: ProblemEntry[], dismissed: ReadonlySet<string>, closed: ReadonlySet<string> | null, at = 0): { shown: Set<number>; listed: string[] } {
  const selected = selectProblems(entries).filter(index => !dismissed.has(entries[index].key));
  const open = closed ? selected.filter(index => !closed.has(entries[index].key)) : selected;
  return { shown: new Set(closed ? open.slice(at % (open.length || 1)).slice(0, 1) : open), listed: selected.map(index => entries[index].key) };
}

/** The app-wide causes. While one is named to ProblemHost, the other cards that only report it again are not drawn. */
export type ProblemCause = "server" | "session";
export function causeOf(raw?: string): ProblemCause | undefined {
  const text = (raw ?? "").trim();
  if (/^Team server unavailable\b|^Failed to fetch\.?$|^Request failed \(50[234]\)$/i.test(text)) return "server";
  if (/^(?:Session expired|Sign in to your team workspace|Request failed \(401\))\.?$/i.test(text)) return "session";
  return undefined;
}

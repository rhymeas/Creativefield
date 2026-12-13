import {useEffect, useState} from "react";

type Example = string | {image:string; before?:string};
type Index = Record<string, Example>;

// Only the two public lists live here. Neither visitor data nor media bytes enter this cache.
function publicList<T>(url: string, parse: (body: unknown) => T) {
  let pending: Promise<T> | undefined;
  let recent: {value:T; until:number} | undefined;
  return () => {
    if (recent && Date.now() < recent.until) return Promise.resolve(recent.value);
    pending ??= fetch(url, {signal:AbortSignal.timeout(8000)}).then(async response => {
      if (!response.ok) throw new Error("Examples unavailable");
      const value = parse(await response.json());
      recent = {value, until:Date.now() + 60_000};
      return value;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}

export const exampleIndex = publicList<Index>("/examples/index.json", body => {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid example index");
  return body as Index;
});
export const examplePool = publicList<string[]>("/examples/pool.json", body => {
  const images = (body as {images?:unknown})?.images;
  if (!Array.isArray(images) || !images.every(file => typeof file === "string")) throw new Error("Invalid example pool");
  return images.map(file => `/examples/${file}`);
});

export function examplePicture(entry: Example | undefined) {
  const file = typeof entry === "string" ? entry : entry?.image;
  return file ? `/examples/${file}` : undefined;
}

function useList<T>(load: () => Promise<T>, enabled: boolean, initial: T) {
  const [list, setList] = useState(initial);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void load().then(items => { if (active) setList(items); }).catch(() => {
      // Built-in tool icons remain usable offline. The next mount can retry.
    });
    return () => { active = false; };
  }, [load, enabled]);
  return list;
}

export const useExampleIndex = (enabled = true) => useList(exampleIndex, enabled, {});
export const useExamplePool = (enabled = true) => useList(examplePool, enabled, []);

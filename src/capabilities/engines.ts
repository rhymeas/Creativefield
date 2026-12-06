/* Video engines: a video model is an engine, and a pack names the engine it runs on in its
   manifest (`engine`). The app shows a video-making pack only when its engine is listed here, so retiring a
   model removes its entry and a model upgrade adds one: data, not code. Which pack a task uses first is the
   task router's order (tasks.ts); what a pack can take (start/end picture, references) is its own inputs. */

export const ENGINES = {
  "hyperflow-h3": { label: "HyperFlow H3 Flash" },
  "pi-h3": { label: "pi-H3" },
} as const;

export type EngineId = keyof typeof ENGINES;

export const isEngineId = (value: unknown): value is EngineId =>
  typeof value === "string" && Object.hasOwn(ENGINES, value);

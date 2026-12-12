/* Decompose asked ahead. When someone reaches for the Layers menu, the picture is stored and Decompose's
   first two questions (where the objects are, where lettering is) go to the word search. A click on Decompose a moment
   later finds them answered: the picture's upload and its first read (together about 3 s) are already done. Nothing
   is shown or changed by asking ahead; a picture that changed since is asked again. */
import type {LayerModels} from "./layer-blocks";
import {DECOMPOSE_FG_PROMPT, DECOMPOSE_TEXT_PROMPT} from "./layer-decompose";

export type DecomposeAhead = {
  /** The picture the answers belong to (imageSignature of the document). */
  signature: string;
  /** The stored picture; null when its upload failed (Decompose then uploads it itself). */
  sourceId: Promise<string | null>;
  answers: Map<string, Promise<unknown>>;
};

const key = (step: "segment" | "instances", sourceId: string, prompt: string, threshold?: number) =>
  `${step}|${sourceId}|${prompt}|${threshold ?? ""}`;

/** Store the picture and ask Decompose's first questions. The objects come first: Decompose waits for them first. */
export function askAhead(signature: string, models: LayerModels, upload: () => Promise<string>): DecomposeAhead {
  const answers = new Map<string, Promise<unknown>>();
  const sourceId = upload().then(id => {
    if (models.runInstances) answers.set(key("instances", id, DECOMPOSE_FG_PROMPT), models.runInstances(id, DECOMPOSE_FG_PROMPT).catch(() => null));
    answers.set(key("segment", id, DECOMPOSE_TEXT_PROMPT), models.runSegment(id, DECOMPOSE_TEXT_PROMPT).catch(() => null));
    return id;
  }, () => null);
  return {signature, sourceId, answers};
}

/** The models with the answers asked ahead: a question asked ahead about the same picture gets that answer; one that
 *  failed or found no word search is asked again the usual way. The answers are masks already stored, so they stay
 *  good for a second Decompose of the same picture. */
export function withAnswers(models: LayerModels, ahead: DecomposeAhead | undefined): LayerModels {
  if (!ahead) return models;
  const take = <T>(asked: string, fresh: () => Promise<T | null>): Promise<T | null> => {
    const early = ahead.answers.get(asked) as Promise<T | null> | undefined;
    return early ? early.then(answer => answer ?? fresh()) : fresh();
  };
  const {runInstances} = models;
  return {
    ...models,
    runSegment: (id, prompt) => take(key("segment", id, prompt), () => models.runSegment(id, prompt)),
    ...(runInstances ? {runInstances: (id: string, prompt: string, threshold?: number) =>
      take(key("instances", id, prompt, threshold), () => runInstances(id, prompt, threshold))} : {}),
  };
}

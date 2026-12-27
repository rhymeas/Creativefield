// What a press on a menu entry that names a workflow opens (Image > Relight, Camera angles, a model in a menu or in
// Models). It never asks whether the workflow can run: the screen it opens says what is missing and offers the next
// step. A press that does nothing is the one thing that must not happen.
import type {Catalogue} from "./api";
import {nativeWorkflowHash} from "./workflow-navigation";

export function workflowPress(catalogue: Catalogue, id: string): {workflow: Catalogue[number]; hash: string} | undefined {
  const workflow = catalogue.find(manifest => manifest.id === id);
  return workflow && {workflow, hash: nativeWorkflowHash(workflow)};
}

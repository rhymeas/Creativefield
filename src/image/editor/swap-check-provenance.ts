export type SwapCheckRecord = {
  source: string;
  reference: string;
  result: string;
  label: string;
  run: string;
};

export type SwapCheckScope = {
  workspaceId: string;
  projectId: string;
  createdAt?: string;
};

/** Machine-readable receipt for the human review shown in the Swap check dialog. */
export function swapCheckProvenance(record: SwapCheckRecord, scope: SwapCheckScope) {
  return {
    schemaVersion: 1,
    kind: "comfyfield-swap-check",
    createdAt: scope.createdAt ?? new Date().toISOString(),
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
    label: record.label,
    runId: record.run,
    assets: {
      source: record.source,
      reference: record.reference,
      result: record.result,
    },
    review: "Human comparison of source, reference and result for identity, pose, scale and lighting. This is not an identity score.",
  };
}

export function swapCheckProvenanceName(run: string) {
  return `swap-check-${run}.json`;
}

/** Saves the receipt as a JSON file. */
export function downloadSwapProvenance(record: SwapCheckRecord, scope: SwapCheckScope) {
  const blob = new Blob([JSON.stringify(swapCheckProvenance(record, scope), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = swapCheckProvenanceName(record.run);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

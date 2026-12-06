export interface SelectionButtons {
  canSelectAll: boolean;
  canDeselectAll: boolean;
}

export function selectionButtons(traceIds: string[], selected: ReadonlySet<string>): SelectionButtons {
  const count = traceIds.filter((id) => selected.has(id)).length;
  return { canSelectAll: count < traceIds.length, canDeselectAll: count > 0 };
}

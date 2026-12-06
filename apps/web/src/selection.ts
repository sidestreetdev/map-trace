export interface SelectionButtons {
  canSelectAll: boolean;
  canDeselectAll: boolean;
}

export function selectionButtons(traceIds: string[], selected: ReadonlySet<string>): SelectionButtons {
  const count = traceIds.filter((id) => selected.has(id)).length;
  return { canSelectAll: count < traceIds.length, canDeselectAll: count > 0 };
}

export type GroupCheckState = "all" | "none" | "some";

/** The group checkbox shows its members: checked for all, unchecked for none, indeterminate for some. */
export function groupCheckState(memberIds: string[], selected: ReadonlySet<string>): GroupCheckState {
  const count = memberIds.filter((id) => selected.has(id)).length;
  if (count === 0) return "none";
  return count === memberIds.length ? "all" : "some";
}

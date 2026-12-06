import { describe, expect, it } from "vitest";
import { selectionButtons } from "./selection.ts";

describe("selectionButtons", () => {
  it("turns both off for an empty list", () => {
    expect(selectionButtons([], new Set())).toEqual({ canSelectAll: false, canDeselectAll: false });
  });

  it("offers only select all when nothing is selected", () => {
    expect(selectionButtons(["a", "b"], new Set())).toEqual({ canSelectAll: true, canDeselectAll: false });
  });

  it("offers both when some traces are selected", () => {
    expect(selectionButtons(["a", "b"], new Set(["a"]))).toEqual({
      canSelectAll: true,
      canDeselectAll: true,
    });
  });

  it("offers only deselect all when every trace is selected", () => {
    expect(selectionButtons(["a", "b"], new Set(["a", "b"]))).toEqual({
      canSelectAll: false,
      canDeselectAll: true,
    });
  });

  it("ignores selected ids that are not in the list", () => {
    expect(selectionButtons(["a"], new Set(["gone"]))).toEqual({ canSelectAll: true, canDeselectAll: false });
  });
});

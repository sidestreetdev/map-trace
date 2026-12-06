import { describe, expect, it } from "vitest";
import { groupCheckState, selectionButtons } from "./selection.ts";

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

describe("groupCheckState", () => {
  it("is all when every member is selected", () => {
    expect(groupCheckState(["a", "b"], new Set(["a", "b"]))).toBe("all");
  });

  it("is none when no member is selected", () => {
    expect(groupCheckState(["a", "b"], new Set())).toBe("none");
  });

  it("is some when only part of the members are selected", () => {
    expect(groupCheckState(["a", "b", "c"], new Set(["b"]))).toBe("some");
  });

  it("is none for an empty group", () => {
    expect(groupCheckState([], new Set(["a"]))).toBe("none");
  });

  it("ignores selected traces outside the group", () => {
    expect(groupCheckState(["a", "b"], new Set(["a", "b", "x"]))).toBe("all");
    expect(groupCheckState(["a", "b"], new Set(["x"]))).toBe("none");
  });
});

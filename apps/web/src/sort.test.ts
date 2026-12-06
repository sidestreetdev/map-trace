import { describe, expect, it } from "vitest";
import { DEFAULT_SORT, parseSortSetting, placeId, type SortableTrace, sortTraces } from "./sort.ts";

function trace(id: string, overrides: Partial<SortableTrace> = {}): SortableTrace {
  return {
    id,
    name: id,
    position: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

const ids = (traces: SortableTrace[]) => traces.map((t) => t.id);

describe("sortTraces", () => {
  const byName = [
    trace("1", { name: "banana" }),
    trace("2", { name: "Apple" }),
    trace("3", { name: "cherry" }),
  ];

  it("sorts by name ascending and ignores case", () => {
    expect(ids(sortTraces(byName, { mode: "name", direction: "asc" }))).toEqual(["2", "1", "3"]);
  });

  it("sorts by name descending", () => {
    expect(ids(sortTraces(byName, { mode: "name", direction: "desc" }))).toEqual(["3", "1", "2"]);
  });

  it("treats names that differ only in case as equal and breaks the tie on id", () => {
    const same = [trace("b", { name: "Field" }), trace("a", { name: "field" })];
    expect(ids(sortTraces(same, { mode: "name", direction: "asc" }))).toEqual(["a", "b"]);
  });

  it("sorts by created time in both directions", () => {
    const traces = [
      trace("mid", { createdAt: "2026-02-01T00:00:00.000Z" }),
      trace("old", { createdAt: "2026-01-01T00:00:00.000Z" }),
      trace("new", { createdAt: "2026-03-01T00:00:00.000Z" }),
    ];
    expect(ids(sortTraces(traces, { mode: "created", direction: "asc" }))).toEqual(["old", "mid", "new"]);
    expect(ids(sortTraces(traces, { mode: "created", direction: "desc" }))).toEqual(["new", "mid", "old"]);
  });

  it("sorts by last modified time in both directions", () => {
    const traces = [
      trace("old", { updatedAt: "2026-01-01T00:00:00.000Z" }),
      trace("new", { updatedAt: "2026-03-01T00:00:00.000Z" }),
    ];
    expect(ids(sortTraces(traces, { mode: "modified", direction: "asc" }))).toEqual(["old", "new"]);
    expect(ids(sortTraces(traces, { mode: "modified", direction: "desc" }))).toEqual(["new", "old"]);
  });

  it("sorts custom by position and ignores the direction", () => {
    const traces = [trace("x", { position: 2 }), trace("y", { position: -1 }), trace("z", { position: 0 })];
    expect(ids(sortTraces(traces, { mode: "custom", direction: "desc" }))).toEqual(["y", "z", "x"]);
  });

  it("does not change the input array", () => {
    const input = [...byName];
    sortTraces(input, { mode: "name", direction: "asc" });
    expect(ids(input)).toEqual(["1", "2", "3"]);
  });
});

describe("placeId", () => {
  it("puts an id above a later id", () => {
    expect(placeId(["a", "b", "c"], "c", "a", "above")).toEqual(["c", "a", "b"]);
  });

  it("puts an id below a later id", () => {
    expect(placeId(["a", "b", "c"], "a", "c", "below")).toEqual(["b", "c", "a"]);
  });

  it("puts an id above the next id without a change", () => {
    expect(placeId(["a", "b", "c"], "a", "b", "above")).toEqual(["a", "b", "c"]);
  });

  it("returns the same order when the target is the moved id", () => {
    expect(placeId(["a", "b"], "a", "a", "below")).toEqual(["a", "b"]);
  });

  it("returns the same order for an unknown id", () => {
    expect(placeId(["a", "b"], "x", "a", "above")).toEqual(["a", "b"]);
  });
});

describe("parseSortSetting", () => {
  it("reads a stored setting", () => {
    expect(parseSortSetting('{"mode":"name","direction":"asc"}')).toEqual({ mode: "name", direction: "asc" });
  });

  it("gives the default when nothing is stored", () => {
    expect(parseSortSetting(null)).toEqual(DEFAULT_SORT);
  });

  it("gives the default for text that is not JSON", () => {
    expect(parseSortSetting("{oops")).toEqual(DEFAULT_SORT);
  });

  it("replaces only the unknown part with the default", () => {
    expect(parseSortSetting('{"mode":"custom","direction":"sideways"}')).toEqual({
      mode: "custom",
      direction: DEFAULT_SORT.direction,
    });
  });
});

import type { Path } from "@map-trace/geo";
import { describe, expect, it } from "vitest";
import { CENTER, createCounter, FIELD, N, OPEN, S, W } from "./fixtures.ts";
import { buildNewTrace } from "./save.ts";
import {
  parseStoredGroup,
  parseStoredTrace,
  parseStoredUserView,
  placeTraces,
  StoredDataError,
  toStoredTraceContent,
  toTrace,
  toTraceGroup,
  toTraceSummary,
} from "./stored.ts";

const CREATED_AT = "2026-01-02T03:04:05.678Z";
const UPDATED_AT = "2026-02-03T04:05:06.789Z";
const timestamp = (iso: string) => ({ toDate: () => new Date(iso) });

const buildFarm = (paths: Path[], dividers: Path[] = []) =>
  buildNewTrace({ name: "Farm", paths, dividers }, { usedColors: [], createId: createCounter() });

const divided = buildFarm(
  [FIELD],
  [
    [S, CENTER, N],
    [W, CENTER],
  ],
);

const toDocument = (content = divided) => ({
  ...toStoredTraceContent(content),
  owner: "uid-1",
  managers: [],
  editors: ["editor@example.com"],
  readers: [],
  version: 3,
  createdAt: timestamp(CREATED_AT),
  updatedAt: timestamp(UPDATED_AT),
});

const colored = {
  ...divided,
  sections: divided.sections.map((s, i) => (i === 0 ? { ...s, color: "#123456" } : s)),
};

describe("toStoredTraceContent", () => {
  it("writes a section color only for a section that has one", () => {
    const [first, second] = toStoredTraceContent(colored).sections;
    expect(first?.color).toBe("#123456");
    expect(second).not.toHaveProperty("color");
  });

  it("writes the geometry as text and the anchors as objects, with no rings", () => {
    const stored = toStoredTraceContent(divided);
    expect(JSON.parse(stored.geometry)).toEqual({ paths: divided.paths, dividers: divided.dividers });
    const [first] = divided.sections;
    expect(stored.sections[0]).toEqual({
      id: first?.id,
      name: first?.name,
      anchor: { lng: first?.anchor[0], lat: first?.anchor[1] },
      areaAcres: first?.areaAcres,
      perimeterM: first?.perimeterM,
    });
  });

  it("writes null acres for an open trace", () => {
    expect(toStoredTraceContent(buildFarm(OPEN))).toMatchObject({
      isClosed: false,
      areaAcres: null,
      sections: [],
    });
  });
});

describe("parseStoredTrace", () => {
  it.each([
    ["an open trace", buildFarm(OPEN)],
    ["a closed trace", buildFarm([FIELD])],
    ["a divided trace without section colors", divided],
    ["a divided trace with a section color", colored],
  ])("reads %s back with the exact same content", (_, content) => {
    expect(parseStoredTrace(toDocument(content))).toEqual({
      ...content,
      owner: "uid-1",
      managers: [],
      editors: ["editor@example.com"],
      readers: [],
      version: 3,
      createdAt: CREATED_AT,
      updatedAt: UPDATED_AT,
    });
  });

  const document = toDocument();
  const [first, ...others] = document.sections;
  const geometryOf = (paths: unknown, dividers: unknown) => JSON.stringify({ paths, dividers });
  const bad: [string, string, object][] = [
    ["a missing owner", "owner", { owner: undefined }],
    ["readers that are not a list", "readers", { readers: "a@example.com" }],
    ["a version of 0", "version", { version: 0 }],
    ["an empty name", "name", { name: "" }],
    ["a bad color", "color", { color: "red" }],
    ["geometry that is not JSON", "geometry", { geometry: "{" }],
    ["geometry that is JSON null", "geometry", { geometry: "null" }],
    ["geometry with no dividers field", "geometry", { geometry: JSON.stringify({ paths: [FIELD] }) }],
    ["a point out of range", "geometry", { geometry: geometryOf([[[200, 0], S]], []) }],
    ["a divider that touches nothing", "geometry", { geometry: geometryOf([FIELD], [[S, CENTER]]) }],
    ["isClosed that does not agree with the geometry", "isClosed", { isClosed: false }],
    ["a negative distance", "distanceM", { distanceM: -1 }],
    ["a closed trace with no acres", "areaAcres", { areaAcres: null }],
    ["a section anchor in the array form", "sections", { sections: [{ ...first, anchor: S }, ...others] }],
    ["a bad section color", "sections", { sections: [{ ...first, color: "red" }, ...others] }],
    ["a missing section", "sections", { sections: others }],
    [
      "an anchor outside its face",
      "sections",
      { sections: [{ ...first, anchor: { lng: 0, lat: 0 } }, ...others] },
    ],
    [
      "two sections with one id",
      "sections",
      { sections: document.sections.map((s) => ({ ...s, id: "same" })) },
    ],
    ["a missing timestamp", "createdAt", { createdAt: null }],
    ["a timestamp with a bad date", "updatedAt", { updatedAt: timestamp("not a date") }],
  ];
  it.each(bad)("rejects %s", (_, field, change) => {
    expect(() => parseStoredTrace({ ...document, ...change }, "trace-1")).toThrow(
      expect.objectContaining({ name: "StoredDataError", field, documentId: "trace-1" }),
    );
  });

  it("rejects data that is not an object", () => {
    expect(() => parseStoredTrace(undefined)).toThrow(StoredDataError);
  });

  it("names the trace in the message when the caller gives its id", () => {
    expect(() => parseStoredTrace({ ...document, name: "" }, "trace-1")).toThrow(
      'Stored document trace-1 has a bad "name": It must be a name.',
    );
  });
});

describe("app types", () => {
  const placement = { position: 2, groupId: "group-1" };
  const loaded = parseStoredTrace(toDocument());

  it("gives a trace with its points and its place, but not the access fields", () => {
    expect(toTrace("trace-1", loaded, placement)).toEqual({
      id: "trace-1",
      ...divided,
      ...placement,
      createdAt: CREATED_AT,
      updatedAt: UPDATED_AT,
    });
  });

  it("gives a summary with no points, anchors, or rings", () => {
    const summary = toTraceSummary("trace-1", loaded, placement);
    expect(summary).not.toHaveProperty("paths");
    expect(summary).not.toHaveProperty("dividers");
    expect(Object.keys(summary.sections[0] ?? {})).toEqual([
      "id",
      "name",
      "color",
      "areaAcres",
      "perimeterM",
    ]);
  });
});

describe("groups and placement", () => {
  it("reads a group", () => {
    const group = parseStoredGroup({ name: "North", createdAt: timestamp(CREATED_AT) });
    expect(toTraceGroup("group-1", group)).toEqual({ id: "group-1", name: "North", createdAt: CREATED_AT });
  });

  it("rejects a group with no name", () => {
    expect(() => parseStoredGroup({ createdAt: timestamp(CREATED_AT) }, "group-1")).toThrow(
      expect.objectContaining({ field: "name", documentId: "group-1" }),
    );
  });

  it("rejects a bad user document", () => {
    expect(() => parseStoredUserView({ order: [1], groupOf: {} })).toThrow(StoredDataError);
    expect(() => parseStoredUserView({ order: [], groupOf: { a: 1 } })).toThrow(StoredDataError);
  });

  it("puts traces that are not in the order at the top, the newest first", () => {
    const traces = [
      { id: "b", createdAt: "2026-01-01T00:00:00.000Z" },
      { id: "a", createdAt: "2026-01-02T00:00:00.000Z" },
      { id: "older", createdAt: "2026-01-03T00:00:00.000Z" },
      { id: "newer", createdAt: "2026-01-04T00:00:00.000Z" },
    ];
    const view = parseStoredUserView({ order: ["a", "deleted", "b"], groupOf: {} });

    const places = placeTraces({ traces, view, groupIds: [] });

    const byPosition = [...places].sort(([, x], [, y]) => x.position - y.position);
    expect(byPosition.map(([id]) => id)).toEqual(["newer", "older", "a", "b"]);
  });

  it("reads a trace as ungrouped when it has no group or its group is gone", () => {
    const traces = ["a", "b", "c"].map((id) => ({ id, createdAt: CREATED_AT }));
    const view = { order: ["a", "b", "c"], groupOf: { a: "group-1", b: "deleted" } };

    const places = placeTraces({ traces, view, groupIds: ["group-1"] });

    expect([...places.values()].map((p) => p.groupId)).toEqual(["group-1", null, null]);
  });
});

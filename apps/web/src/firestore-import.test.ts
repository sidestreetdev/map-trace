import { describe, expect, it } from "vitest";
import { deriveTraceId, placeImportedTraces } from "./firestore-import.ts";

const place = (id: string, groupId: string | null = null) => ({ id, otherId: `other-${id}`, groupId });

describe("deriveTraceId", () => {
  it("gives a UUID that depends on the account and on the id in the file", async () => {
    const id = await deriveTraceId("owner", "a");
    expect(id).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    expect(await deriveTraceId("owner", "a")).toBe(id);
    expect(await deriveTraceId("manager", "a")).not.toBe(id);
    expect(await deriveTraceId("owner", "b")).not.toBe(id);
  });
});

describe("placeImportedTraces", () => {
  it("puts the traces above the others, in file order, and into their groups", () => {
    const view = { order: ["x", "y"], groupOf: { x: "g1" } };
    expect(placeImportedTraces(view, [place("b", "g2"), place("a")])).toEqual({
      order: ["b", "a", "x", "y"],
      groupOf: { x: "g1", b: "g2" },
    });
  });

  it("changes nothing the second time", () => {
    const traces = [place("b", "g2"), place("a")];
    const once = placeImportedTraces({ order: ["x"], groupOf: {} }, traces);
    expect(placeImportedTraces(once, traces)).toEqual(once);
  });

  it("keeps the place of a trace that has its other id there", () => {
    const view = { order: ["other-a", "b", "x"], groupOf: { "other-a": "g1", b: "g1" } };
    expect(placeImportedTraces(view, [place("a", "g1")])).toEqual({
      order: ["a", "b", "x"],
      groupOf: { b: "g1", a: "g1" },
    });
  });
});

import { computeFaces, type LngLat, type Path, ringAreaM2 } from "@map-trace/geo";
import { describe, expect, it } from "vitest";
import { layoutSections, type SectionDraft } from "./sections.ts";

const SW: LngLat = [-105, 40];
const S: LngLat = [-104.9996, 40];
const SE: LngLat = [-104.9992, 40];
const NE: LngLat = [-104.9992, 40.0006];
const N: LngLat = [-104.9996, 40.0006];
const NW: LngLat = [-105, 40.0006];
const RING: Path = [SW, S, SE, NE, N, NW, SW];
const WEST: LngLat = [-104.9998, 40.0003];
const EAST: LngLat = [-104.9994, 40.0003];

let counter = 0;
const newKey = () => `new-${++counter}`;
const saved = (id: string, name: string, anchor: LngLat): SectionDraft => ({
  key: id,
  id,
  name,
  color: null,
  anchor,
});

describe("layoutSections", () => {
  it("names new faces Section 1 and Section 2, and their areas sum to the ring", () => {
    const layout = layoutSections(computeFaces(RING, [[S, N]]), [], newKey);
    expect(layout.live.map((s) => s.section.name).sort()).toEqual(["Section 1", "Section 2"]);
    const sum = layout.live.reduce((total, s) => total + s.areaAcres, 0);
    expect(sum * 4046.8564224).toBeCloseTo(ringAreaM2(RING), 6);
  });

  it("keeps a saved name on the face that holds its anchor", () => {
    const layout = layoutSections(computeFaces(RING, [[S, N]]), [saved("w", "West hay", WEST)], newKey);
    const west = layout.live.find((s) => s.section.id === "w");
    expect(west?.section.anchor[0]).toBeLessThan(S[0]);
    expect(layout.live).toHaveLength(2);
  });

  it("gives a shared face to the older section and marks the younger one removed", () => {
    const sections = [saved("a", "West hay", WEST), saved("b", "East pasture", EAST)];
    const layout = layoutSections(computeFaces(RING, []), sections, newKey);
    expect(layout.live.map((s) => s.section.id)).toEqual(["a"]);
    expect(layout.removed.map((s) => s.id)).toEqual(["b"]);
  });

  it("gives a removed section its face back when the divider returns", () => {
    const sections = [saved("a", "West hay", WEST), saved("b", "East pasture", EAST)];
    const merged = layoutSections(computeFaces(RING, []), sections, newKey);
    const split = layoutSections(computeFaces(RING, [[S, N]]), merged.sections, newKey);
    expect(split.live.map((s) => s.section.name).sort()).toEqual(["East pasture", "West hay"]);
    expect(split.removed).toEqual([]);
  });

  it("moves an anchor away from a divider that comes close to it", () => {
    const nearDivider: LngLat = [-104.99961, 40.0003];
    const layout = layoutSections(
      computeFaces(RING, [[S, N]]),
      [saved("w", "West hay", nearDivider)],
      newKey,
    );
    const west = layout.live.find((s) => s.section.id === "w");
    expect(west?.section.anchor[0]).toBeCloseTo(-104.9998, 6);
  });

  it("leaves an anchor that is away from the edges where it is", () => {
    const layout = layoutSections(computeFaces(RING, [[S, N]]), [saved("w", "West hay", WEST)], newKey);
    expect(layout.live.find((s) => s.section.id === "w")?.section.anchor).toEqual(WEST);
  });

  it("keeps the color of a section whose anchor moves, and gives a new section none", () => {
    const nearDivider: LngLat = [-104.99961, 40.0003];
    const colored = { ...saved("w", "West hay", nearDivider), color: "#123456" };
    const layout = layoutSections(computeFaces(RING, [[S, N]]), [colored], newKey);
    expect(layout.live.map((s) => [s.section.id, s.section.color])).toEqual([
      ["w", "#123456"],
      [null, null],
    ]);
  });

  it("drops a new section that was never saved when it loses its face", () => {
    const split = layoutSections(computeFaces(RING, [[S, N]]), [], newKey);
    const merged = layoutSections(computeFaces(RING, []), split.sections, newKey);
    expect(merged.sections).toHaveLength(1);
    expect(merged.removed).toEqual([]);
  });
});

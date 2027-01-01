import { describe, expect, it } from "vitest";
import {
  LABEL_GAP_PX,
  type LabelPlacement,
  type LabelToPlace,
  MAX_MOVE_PX,
  type PixelPoint,
  placeLabels,
} from "./label-placement.ts";

const NAME_SIZE = { width: 60, height: 24 };
const FULL_SIZE = { width: 120, height: 24 };
const AT_ANCHOR_WITH_AREA: LabelPlacement = { offset: [0, 0], showsArea: true };

const rectangle = (left: number, top: number, right: number, bottom: number): PixelPoint[] => [
  [left, top],
  [right, top],
  [right, bottom],
  [left, bottom],
  [left, top],
];

/** A label in the middle of a rectangular section. */
const labelIn = (sectionRing: PixelPoint[], sizes: Partial<LabelToPlace> = {}): LabelToPlace => {
  const [left, top] = sectionRing[0] as PixelPoint;
  const [right, bottom] = sectionRing[2] as PixelPoint;
  return {
    anchor: [(left + right) / 2, (top + bottom) / 2],
    sectionRing,
    nameSize: NAME_SIZE,
    fullSize: FULL_SIZE,
    ...sizes,
  };
};

function toVisibleBoxes(labels: LabelToPlace[], placements: (LabelPlacement | null)[]) {
  return labels.flatMap((label, i) => {
    const placement = placements[i];
    if (!placement) return [];
    const { width, height } = placement.showsArea ? label.fullSize : label.nameSize;
    const x = label.anchor[0] + placement.offset[0];
    const y = label.anchor[1] + placement.offset[1];
    return [{ left: x - width / 2, right: x + width / 2, top: y - height / 2, bottom: y + height / 2 }];
  });
}

/** The smallest gap between two visible labels. Negative if two labels overlap. */
function smallestGap(labels: LabelToPlace[], placements: (LabelPlacement | null)[]): number {
  const boxes = toVisibleBoxes(labels, placements);
  const gaps = boxes.flatMap((a, i) =>
    boxes
      .slice(i + 1)
      .map((b) => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom)),
  );
  return Math.min(...gaps);
}

/** A grid of 5 by 4 square sections, as on a map at different zooms. */
const gridOfSections = (sectionSize: number): LabelToPlace[] =>
  Array.from({ length: 20 }, (_, i) => {
    const left = (i % 5) * sectionSize;
    const top = Math.floor(i / 5) * sectionSize;
    return labelIn(rectangle(left, top, left + sectionSize, top + sectionSize));
  });

describe("placeLabels", () => {
  it("keeps labels with room at their anchors", () => {
    const labels = [labelIn(rectangle(0, 0, 200, 200)), labelIn(rectangle(200, 0, 400, 200))];
    expect(placeLabels(labels)).toEqual([AT_ANCHOR_WITH_AREA, AT_ANCHOR_WITH_AREA]);
  });

  it("keeps a label at its anchor if it is wider than its section and has no neighbor", () => {
    expect(placeLabels([labelIn(rectangle(0, 0, 30, 300))])).toEqual([AT_ANCHOR_WITH_AREA]);
  });

  it("moves one of two labels a short distance if the full labels overlap", () => {
    const labels = [labelIn(rectangle(0, 0, 100, 200)), labelIn(rectangle(100, 0, 200, 200))];

    const placements = placeLabels(labels);

    expect(placements.map((p) => p?.showsArea)).toEqual([true, true]);
    const distances = placements.map((p) => Math.hypot(...(p as LabelPlacement).offset));
    expect(distances.filter((d) => d === 0)).toHaveLength(1);
    expect(Math.max(...distances)).toBeLessThanOrEqual(MAX_MOVE_PX);
    expect(smallestGap(labels, placements)).toBeGreaterThanOrEqual(LABEL_GAP_PX);
  });

  it("prefers a farther place inside the section to a nearer place across its edge", () => {
    const lowSize = { width: 120, height: 10 };
    const section = rectangle(0, 0, 200, 100);
    const blocker: LabelToPlace = {
      anchor: [100, 35],
      sectionRing: section,
      nameSize: lowSize,
      fullSize: lowSize,
    };
    // A move up by 8 px is clear of the blocker, but it puts the top of the label on the edge of the section.
    const label = labelIn(section, { anchor: [100, 20], nameSize: FULL_SIZE });

    expect(placeLabels([blocker, label])).toEqual([
      AT_ANCHOR_WITH_AREA,
      { offset: [0, 40], showsArea: true },
    ]);
  });

  it("keeps the center of a moved label in its own section", () => {
    const sectionSize = 40;
    const placements = placeLabels(gridOfSections(sectionSize)).filter((p) => p !== null);
    const moves = placements.flatMap((p) => p.offset.map(Math.abs));
    expect(Math.max(...moves)).toBeGreaterThan(0);
    expect(Math.max(...moves)).toBeLessThan(sectionSize / 2);
  });

  it("drops the area before it hides a name", () => {
    // The sections are too low for a move, and wide enough only for the names.
    const labels = [0, 1, 2].map((i) => labelIn(rectangle(i * 70, 0, (i + 1) * 70, 20)));

    const placements = placeLabels(labels);

    expect(placements.every((p) => p !== null)).toBe(true);
    expect(placements.some((p) => p?.showsArea === false)).toBe(true);
    expect(smallestGap(labels, placements)).toBeGreaterThanOrEqual(LABEL_GAP_PX);
  });

  it("does not show an area over the name of a later label", () => {
    // The area of the first label has room only if the name of the second label does not count.
    const fullSize = { width: 150, height: 24 };
    const labels = [
      labelIn(rectangle(0, 0, 70, 20), { fullSize }),
      labelIn(rectangle(70, 0, 140, 20), { fullSize }),
    ];

    const placements = placeLabels(labels);

    expect(placements).toEqual([
      { offset: [0, 0], showsArea: false },
      { offset: [0, 0], showsArea: false },
    ]);
  });

  it("hides a later label if no place is clear", () => {
    const labels = [labelIn(rectangle(0, 0, 10, 10)), labelIn(rectangle(10, 0, 20, 10))];
    expect(placeLabels(labels)).toEqual([AT_ANCHOR_WITH_AREA, null]);
  });

  it("gives the same result after a pan", () => {
    const labels = gridOfSections(60);
    const panned = labels.map((label) => ({
      ...label,
      anchor: [label.anchor[0] + 512, label.anchor[1] - 256] as PixelPoint,
      sectionRing: label.sectionRing.map(([x, y]): PixelPoint => [x + 512, y - 256]),
    }));
    expect(placeLabels(panned)).toEqual(placeLabels(labels));
  });

  it.each([200, 100, 60, 40, 20, 5, 0.1])("keeps 20 labels apart in sections of %d px", (sectionSize) => {
    const labels = gridOfSections(sectionSize);
    expect(smallestGap(labels, placeLabels(labels))).toBeGreaterThanOrEqual(LABEL_GAP_PX);
  });
});

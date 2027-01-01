import { isStrictlyInsideRing } from "@map-trace/geo";

/** x and y in pixels, with y down. */
export type PixelPoint = [number, number];

export interface LabelSize {
  width: number;
  height: number;
}

export interface LabelToPlace {
  anchor: PixelPoint;
  /** The closed ring of the section that the label names. */
  sectionRing: PixelPoint[];
  nameSize: LabelSize;
  /** The size of the name and the area together. Equal to `nameSize` if the label has no area. */
  fullSize: LabelSize;
}

export interface LabelPlacement {
  /** From the anchor to the center of the label. */
  offset: PixelPoint;
  showsArea: boolean;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface PlacedLabel {
  placement: LabelPlacement;
  box: Box;
}

// MapLibre rounds each marker to whole pixels, so two labels can come up to 2 px closer than calculated.
export const LABEL_GAP_PX = 4;
const MOVE_STEP_PX = 8;
// Two label heights. A label farther from its anchor is hard to match with its section.
export const MAX_MOVE_PX = 48;

const ANCHOR_OFFSET: PixelPoint = [0, 0];

/** Nearest first. The sort is stable, so equal distances always keep the same order. */
function buildMovedOffsets(): PixelPoint[] {
  const offsets: PixelPoint[] = [];
  for (let y = -MAX_MOVE_PX; y <= MAX_MOVE_PX; y += MOVE_STEP_PX) {
    for (let x = -MAX_MOVE_PX; x <= MAX_MOVE_PX; x += MOVE_STEP_PX) {
      const distance = Math.hypot(x, y);
      if (distance > 0 && distance <= MAX_MOVE_PX) offsets.push([x, y]);
    }
  }
  return offsets.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
}

const MOVED_OFFSETS = buildMovedOffsets();

function toBox([x, y]: PixelPoint, { width, height }: LabelSize): Box {
  return { left: x - width / 2, top: y - height / 2, right: x + width / 2, bottom: y + height / 2 };
}

const areTooClose = (a: Box, b: Box): boolean =>
  a.left < b.right + LABEL_GAP_PX &&
  b.left < a.right + LABEL_GAP_PX &&
  a.top < b.bottom + LABEL_GAP_PX &&
  b.top < a.bottom + LABEL_GAP_PX;

function areCornersInside(ring: PixelPoint[], { left, top, right, bottom }: Box): boolean {
  const corners: PixelPoint[] = [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ];
  return corners.every((corner) => isStrictlyInsideRing(ring, corner));
}

/**
 * The anchor if it is clear. If not, the nearest clear place with the whole label in its section, and then the nearest
 * clear place with only the center in its section. Null if no place is clear.
 */
function findPlace(label: LabelToPlace, showsArea: boolean, otherBoxes: Box[]): PlacedLabel | null {
  const size = showsArea ? label.fullSize : label.nameSize;
  const [anchorX, anchorY] = label.anchor;
  let nearestWithCenterInside: PlacedLabel | null = null;
  for (const offset of [ANCHOR_OFFSET, ...MOVED_OFFSETS]) {
    const center: PixelPoint = [anchorX + offset[0], anchorY + offset[1]];
    const box = toBox(center, size);
    if (otherBoxes.some((other) => areTooClose(box, other))) continue;
    const placed: PlacedLabel = { placement: { offset, showsArea }, box };
    if (offset === ANCHOR_OFFSET) return placed;
    if (!isStrictlyInsideRing(label.sectionRing, center)) continue;
    if (areCornersInside(label.sectionRing, box)) return placed;
    nearestWithCenterInside ??= placed;
  }
  return nearestWithCenterInside;
}

/**
 * Finds places where no two labels overlap. Null means that the label has no clear place. Earlier labels win.
 *
 * All names get a place before any area, so that an area never hides a name. The result depends only on the input, so
 * the same view always looks the same.
 */
export function placeLabels(labels: LabelToPlace[]): (LabelPlacement | null)[] {
  const placed: (PlacedLabel | null)[] = labels.map(() => null);
  const boxesOfOthers = (index: number): Box[] =>
    placed.flatMap((other, i) => (other && i !== index ? [other.box] : []));

  labels.forEach((label, i) => {
    placed[i] = findPlace(label, false, boxesOfOthers(i));
  });
  labels.forEach((label, i) => {
    const others = boxesOfOthers(i);
    // The name gets a second search, because a label before it can leave a better place free.
    placed[i] = findPlace(label, true, others) ?? findPlace(label, false, others);
  });
  return placed.map((p) => p?.placement ?? null);
}

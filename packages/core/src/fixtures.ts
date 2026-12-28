import type { LngLat, Path } from "@map-trace/geo";
import { expect } from "vitest";

// A square near Boulder, CO, about 68 m by 67 m, with the middle of each side as a vertex too, so dividers can end there.
export const SW: LngLat = [-105, 40];
export const S: LngLat = [-104.9996, 40];
export const SE: LngLat = [-104.9992, 40];
export const E: LngLat = [-104.9992, 40.0003];
export const NE: LngLat = [-104.9992, 40.0006];
export const N: LngLat = [-104.9996, 40.0006];
export const NW: LngLat = [-105, 40.0006];
export const W: LngLat = [-105, 40.0003];
export const CENTER: LngLat = [-104.9996, 40.0003];
export const FIELD: Path = [SW, S, SE, E, NE, N, NW, W, SW];

export const OPEN: Path[] = [
  [
    [-93.1, 44.9],
    [-93.09, 44.9],
  ],
  [
    [-93.08, 44.9],
    [-93.08, 44.91],
    [-93.07, 44.91],
  ],
];
export const TRIANGLE: Path[] = [
  [
    [-93.1, 44.9],
    [-93.09, 44.9],
    [-93.095, 44.91],
    [-93.1, 44.9],
  ],
];

export const expectClose = (actual: number | null | undefined, expected: number, relative = 1e-9) =>
  expect(Math.abs((actual ?? Number.NaN) - expected) / expected).toBeLessThan(relative);

/** Ids in the order of their creation: id-1, id-2, and so on. */
export function createCounter(): () => string {
  let n = 0;
  return () => `id-${++n}`;
}

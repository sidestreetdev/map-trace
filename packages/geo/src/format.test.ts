import { describe, expect, it } from "vitest";
import { formatAcres, formatDistance } from "./format.ts";

describe("formatDistance", () => {
  it("uses feet and meters under 0.1 mile", () => {
    // 100 m = 328.08 ft
    expect(formatDistance(100)).toEqual({ primary: "328 ft", secondary: "100 m" });
  });

  it("switches to miles at 0.1 mile (160.9344 m = 528 ft)", () => {
    expect(formatDistance(160.9)).toEqual({ primary: "528 ft", secondary: "161 m" });
    expect(formatDistance(160.9344)).toEqual({ primary: "0.10 mi", secondary: "161 m" });
  });

  it("uses kilometers at 1 km and above", () => {
    // 5551759.4 m / 1609.344 m per mi = 3449.70 mi
    expect(formatDistance(5551759.4)).toEqual({ primary: "3,449.70 mi", secondary: "5,551.76 km" });
  });

  it("shows zero as feet", () => {
    expect(formatDistance(0)).toEqual({ primary: "0 ft", secondary: "0 m" });
  });
});

describe("formatAcres", () => {
  it("shows 2 decimals under 10 acres and 1 decimal above", () => {
    expect(formatAcres(1.0016)).toBe("1.00 ac");
    expect(formatAcres(108.45)).toBe("108.5 ac");
  });
});

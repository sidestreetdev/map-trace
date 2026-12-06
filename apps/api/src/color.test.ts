import { describe, expect, it } from "vitest";
import { PALETTE, pickColor } from "./color.ts";

const HEX = /^#[0-9a-f]{6}$/;

describe("pickColor", () => {
  it("returns lowercase hex colors from the palette", () => {
    for (const r of [0, 0.25, 0.5, 0.999]) {
      const c = pickColor([], () => r);
      expect(c).toMatch(HEX);
      expect(PALETTE).toContain(c);
    }
  });

  it("avoids used colors while free ones remain, whatever the random draw", () => {
    const used = PALETTE.slice(0, PALETTE.length - 2).map((c) => c.toUpperCase());
    const free = PALETTE.slice(-2);
    for (const r of [0, 0.3, 0.6, 0.999]) {
      expect(free).toContain(pickColor(used, () => r));
    }
  });

  it("gives every palette color once when picking in turn", () => {
    const used: string[] = [];
    for (let i = 0; i < PALETTE.length; i++) used.push(pickColor(used));
    expect(new Set(used).size).toBe(PALETTE.length);
  });

  it("still returns a palette color when all are in use", () => {
    const c = pickColor(PALETTE, () => 0.5);
    expect(c).toMatch(HEX);
    expect(PALETTE).toContain(c);
  });
});

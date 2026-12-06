// Bright, saturated colors that stand out on dark green and brown imagery. No white or near-white: the overlay draws
// white place names and borders. Migration 002 copies this list to color existing traces, so keep the two in step.
export const PALETTE = [
  "#facc15",
  "#22d3ee",
  "#e879f9",
  "#fb923c",
  "#a3e635",
  "#f472b6",
  "#38bdf8",
  "#a78bfa",
  "#2dd4bf",
  "#f87171",
] as const;

/** A random palette color not in `used`. If all are in use, a random palette color. */
export function pickColor(used: Iterable<string>, random: () => number = Math.random): string {
  const taken = new Set([...used].map((c) => c.toLowerCase()));
  const free = PALETTE.filter((c) => !taken.has(c));
  const pool = free.length > 0 ? free : PALETTE;
  return pool[Math.floor(random() * pool.length)] as string;
}

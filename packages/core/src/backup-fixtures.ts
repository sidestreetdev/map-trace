import { buildBackup, toBackupText } from "./backup.ts";
import { CENTER, FIELD, N, OPEN, S } from "./fixtures.ts";
import { buildNewTrace } from "./save.ts";
import type { Trace } from "./types.ts";

export const GROUP_ID = "00000000-0000-4000-8000-0000000000aa";
export const GROUP = { id: GROUP_ID, name: "Farm", createdAt: "2024-01-01T00:00:00.000Z" };
export const EXPORTED_AT = new Date("2026-12-30T10:00:00Z");

export const traceId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const trace = (n: number, changes: Partial<Trace> = {}): Trace => ({
  ...buildNewTrace({ name: `Trace ${n}`, paths: OPEN }, { usedColors: [] }),
  id: traceId(n),
  groupId: null,
  position: n,
  createdAt: "2024-05-01T12:00:00.000Z",
  updatedAt: "2024-05-02T12:00:00.000Z",
  ...changes,
});

/** A field with two sections, in the group. */
export const dividedTrace = (n: number, changes: Partial<Trace> = {}) =>
  trace(n, {
    ...buildNewTrace({ name: "Divided", paths: [FIELD], dividers: [[S, CENTER, N]] }, { usedColors: [] }),
    groupId: GROUP_ID,
    ...changes,
  });

export const exportText = (traces: Trace[], groups = [GROUP]) =>
  toBackupText(buildBackup({ traces, groups }, EXPORTED_AT));

/** The text of a valid backup with two traces, after `change` changes its data. */
// biome-ignore lint/suspicious/noExplicitAny: a test writes values with wrong types.
export function changedText(change: (file: any) => void): string {
  const file = JSON.parse(exportText([trace(1), dividedTrace(2)]));
  change(file);
  return JSON.stringify(file);
}

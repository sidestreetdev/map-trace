import type { LngLat, Path } from "@map-trace/geo";
import type { SectionInput, TraceInput } from "./types.ts";

// The same limits as the request schemas in apps/api/src/app.ts.
const MAX_NAME_LENGTH = 200;
const MAX_PATHS = 500;
const MIN_PATH_POINTS = 2;
const MAX_PATH_POINTS = 10_000;
const MAX_DIVIDERS = 500;
const MAX_SECTIONS = 1000;
const MAX_SELECTED_IDS = 1000;
const MAX_LNG = 180;
const MAX_LAT = 90;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** The user broke a rule. The message is for the user. */
export class InvalidTraceError extends Error {
  override readonly name = "InvalidTraceError";
}

/** What a save needs. On an update, a missing color keeps the color, and missing sections keep the sections. */
export type TraceSaveInput = Pick<TraceInput, "name" | "paths"> & Partial<TraceInput> & { color?: string };

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function isName(value: unknown): value is string {
  if (typeof value !== "string") return false;
  // Characters, not UTF-16 units, the same as JSON Schema.
  const length = [...value].length;
  return length >= 1 && length <= MAX_NAME_LENGTH;
}

export const isColor = (value: unknown): value is string =>
  typeof value === "string" && HEX_COLOR.test(value);

const isWithin = (value: unknown, limit: number) =>
  typeof value === "number" && value >= -limit && value <= limit;

export const isPoint = (value: unknown): value is LngLat =>
  Array.isArray(value) && value.length === 2 && isWithin(value[0], MAX_LNG) && isWithin(value[1], MAX_LAT);

export const isAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
export const isAmountOrNull = (value: unknown): value is number | null => value === null || isAmount(value);

export function assertName(name: unknown): asserts name is string {
  if (!isName(name)) throw new InvalidTraceError(`A name needs 1 to ${MAX_NAME_LENGTH} characters.`);
}

export function assertColor(color: unknown): asserts color is string {
  if (!isColor(color)) throw new InvalidTraceError("A color must look like #1a2b3c.");
}

function assertPoints(path: unknown[]) {
  if (!path.every(isPoint)) {
    throw new InvalidTraceError(
      `A point needs a longitude from -${MAX_LNG} to ${MAX_LNG} and a latitude from -${MAX_LAT} to ${MAX_LAT}.`,
    );
  }
}

export function assertPaths(paths: unknown): asserts paths is Path[] {
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > MAX_PATHS) {
    throw new InvalidTraceError(`A trace needs 1 to ${MAX_PATHS} paths.`);
  }
  for (const path of paths) {
    if (!Array.isArray(path) || path.length < MIN_PATH_POINTS || path.length > MAX_PATH_POINTS) {
      throw new InvalidTraceError(`A path needs ${MIN_PATH_POINTS} to ${MAX_PATH_POINTS} points.`);
    }
    assertPoints(path);
  }
}

/** Checks only the shape. The divider rules, such as at least 2 points, are in findDividerProblem. */
export function assertDividers(dividers: unknown): asserts dividers is Path[] {
  if (!Array.isArray(dividers) || dividers.length > MAX_DIVIDERS) {
    throw new InvalidTraceError(`A trace can have at most ${MAX_DIVIDERS} dividers.`);
  }
  for (const divider of dividers) {
    if (!Array.isArray(divider) || divider.length > MAX_PATH_POINTS) {
      throw new InvalidTraceError(`A divider can have at most ${MAX_PATH_POINTS} points.`);
    }
    assertPoints(divider);
  }
}

function assertSections(sections: unknown): asserts sections is SectionInput[] {
  if (!Array.isArray(sections) || sections.length > MAX_SECTIONS) {
    throw new InvalidTraceError(`A trace can have at most ${MAX_SECTIONS} sections.`);
  }
  for (const section of sections) {
    if (!isRecord(section)) throw new InvalidTraceError("A section needs a name and an anchor.");
    assertName(section.name);
    assertPoints([section.anchor]);
  }
}

export function assertTraceInput(input: TraceSaveInput): void {
  assertName(input.name);
  if (input.color !== undefined) assertColor(input.color);
  assertPaths(input.paths);
  if (input.dividers !== undefined) assertDividers(input.dividers);
  if (input.sections !== undefined) assertSections(input.sections);
}

export function assertSelectedIds(ids: unknown): asserts ids is string[] {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_SELECTED_IDS) {
    throw new InvalidTraceError(`A selection needs 1 to ${MAX_SELECTED_IDS} ids.`);
  }
  if (!ids.every((id) => typeof id === "string" && id !== "")) {
    throw new InvalidTraceError("Each id in a selection must be text.");
  }
  if (new Set(ids).size !== ids.length) throw new InvalidTraceError("An id is in the selection twice.");
}

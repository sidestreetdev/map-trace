import {
  DIVIDER_PROBLEM_MESSAGES,
  findDividerProblem,
  measure,
  type Path,
  traceDistanceM,
} from "@map-trace/geo";
import { pickColor } from "./color.ts";
import { assertTraceInput, InvalidTraceError, type TraceSaveInput } from "./input.ts";
import { computeSections, type SavedSection } from "./sections.ts";
import type { Trace } from "./types.ts";

export interface TraceMeasurements {
  isClosed: boolean;
  /** The total fence: the paths plus the dividers. */
  distanceM: number;
  areaAcres: number | null;
}

/** Everything that a save writes about the trace itself, before the conversion to the stored form. */
export type TraceContent = TraceMeasurements &
  Pick<Trace, "name" | "color" | "paths" | "dividers" | "sections">;

const createUuid = () => crypto.randomUUID();

/** Throws InvalidTraceError if the ring crosses itself or a divider breaks a rule. */
export function measureTrace(paths: Path[], dividers: Path[]): TraceMeasurements {
  const measurement = measure(paths);
  if (measurement.kind === "self-intersecting") throw new InvalidTraceError("Ring crosses itself");
  const isClosed = measurement.kind === "closed";
  const problem = findDividerProblem(isClosed ? (paths[0] as Path) : null, dividers);
  if (problem) throw new InvalidTraceError(DIVIDER_PROBLEM_MESSAGES[problem]);
  return {
    isClosed,
    distanceM: measurement.distanceM + traceDistanceM(dividers),
    areaAcres: measurement.areaAcres,
  };
}

function buildContent(
  input: TraceSaveInput,
  saved: { color: string; sections: SavedSection[] },
  createId: () => string,
): TraceContent {
  const { name, paths, dividers = [] } = input;
  return {
    name,
    color: (input.color ?? saved.color).toLowerCase(),
    paths,
    dividers,
    ...measureTrace(paths, dividers),
    sections: computeSections({
      ring: paths[0] as Path,
      dividers,
      saved: saved.sections,
      requested: input.sections,
      createId,
    }),
  };
}

export interface NewTraceOptions {
  /** The colors of the other traces. A trace with no color in the input gets a different one, if one is free. */
  usedColors: Iterable<string>;
  createId?: () => string;
  random?: () => number;
}

/** Checks the input of a new trace and calculates its content. Throws InvalidTraceError if the input is bad. */
export function buildNewTrace(
  input: TraceSaveInput,
  { usedColors, createId = createUuid, random }: NewTraceOptions,
): TraceContent {
  assertTraceInput(input);
  return buildContent(input, { color: pickColor(usedColors, random), sections: [] }, createId);
}

export interface TraceUpdateOptions {
  /** The trace before this save. */
  saved: { color: string; sections: SavedSection[] };
  createId?: () => string;
}

/** Checks the new input of a saved trace and calculates its content. Throws InvalidTraceError if the input is bad. */
export function buildTraceUpdate(
  input: TraceSaveInput,
  { saved, createId = createUuid }: TraceUpdateOptions,
): TraceContent {
  assertTraceInput(input);
  return buildContent(input, saved, createId);
}

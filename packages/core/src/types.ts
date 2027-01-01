import type { LngLat, Path } from "@map-trace/geo";

export interface SectionSummary {
  id: string;
  name: string;
  /** Null when the section uses the color of its trace. */
  color: string | null;
  areaAcres: number;
  perimeterM: number;
}

export interface Section extends SectionSummary {
  /** A point inside the section. The section name shows here on the map. */
  anchor: LngLat;
  ring: Path;
}

export interface TraceSummary {
  id: string;
  name: string;
  color: string;
  /** Null when the trace is in no group. */
  groupId: string | null;
  isClosed: boolean;
  distanceM: number;
  areaAcres: number | null;
  /** Place in the custom order. Lower comes first. */
  position: number;
  createdAt: string;
  updatedAt: string;
  /** Empty when the trace has no dividers. */
  sections: SectionSummary[];
}

export interface Trace extends TraceSummary {
  paths: Path[];
  dividers: Path[];
  sections: Section[];
}

/** It has no color, because a save keeps the color of each saved section. */
export interface SectionInput {
  /** Missing for a section that the editor made since the last save. */
  id?: string;
  name: string;
  anchor: LngLat;
}

export interface TraceInput {
  name: string;
  paths: Path[];
  dividers: Path[];
  sections: SectionInput[];
}

export interface TraceGroup {
  id: string;
  name: string;
  createdAt: string;
}

/** Everything that the list of one person shows. */
export interface AllTraces {
  traces: Trace[];
  groups: TraceGroup[];
}

export interface SelectionSummary {
  count: number;
  distanceM: number;
  /** Plain sum of the stored acres of the closed traces. Null when none is closed. */
  summedAcres: number | null;
  /** Area of the union of the closed rings, so an overlap counts once. Null when none is closed. */
  coveredAcres: number | null;
  /** Length of the union of the selected lines, so a shared fence counts once. */
  coveredDistanceM: number;
}

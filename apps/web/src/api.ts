import type { LngLat, Path } from "@map-trace/geo";

export interface SectionSummary {
  id: string;
  name: string;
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

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}) as { message?: string });
    throw new Error(detail.message ?? `${method} ${url} failed: ${res.status}`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
  list: () => call<TraceSummary[]>("GET", "/api/traces"),
  get: (id: string) => call<Trace>("GET", `/api/traces/${id}`),
  create: (trace: TraceInput) => call<Trace>("POST", "/api/traces", trace),
  update: (id: string, trace: TraceInput) => call<Trace>("PUT", `/api/traces/${id}`, trace),
  setColor: (id: string, color: string) => call<TraceSummary>("PATCH", `/api/traces/${id}`, { color }),
  summarize: (ids: string[]) => call<SelectionSummary>("POST", "/api/traces/summary", { ids }),
  reorder: (ids: string[]) => call<void>("PUT", "/api/traces/order", { ids }),
  remove: (id: string) => call<void>("DELETE", `/api/traces/${id}`),
  setGroup: (id: string, groupId: string | null) =>
    call<TraceSummary>("PATCH", `/api/traces/${id}`, { groupId }),
  groups: () => call<TraceGroup[]>("GET", "/api/groups"),
  createGroup: (name: string) => call<TraceGroup>("POST", "/api/groups", { name }),
  renameGroup: (id: string, name: string) => call<TraceGroup>("PATCH", `/api/groups/${id}`, { name }),
  removeGroup: (id: string) => call<void>("DELETE", `/api/groups/${id}`),
};

import type { Path } from "@map-trace/geo";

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
}

export interface Trace extends TraceSummary {
  paths: Path[];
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
  create: (name: string, paths: Path[]) => call<Trace>("POST", "/api/traces", { name, paths }),
  update: (id: string, name: string, paths: Path[]) =>
    call<Trace>("PUT", `/api/traces/${id}`, { name, paths }),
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

import type { SelectionSummary, Trace, TraceGroup, TraceInput, TraceSummary } from "@map-trace/core/types";

export type * from "@map-trace/core/types";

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

/** The calls that the app makes to its trace store. A rejected promise has a message for the user. */
export interface TraceApi {
  list(): Promise<TraceSummary[]>;
  get(id: string): Promise<Trace>;
  create(trace: TraceInput): Promise<Trace>;
  update(id: string, trace: TraceInput): Promise<Trace>;
  setColor(id: string, color: string): Promise<TraceSummary>;
  /** The ids can name traces and sections. An id that matches nothing is ignored. */
  summarize(ids: string[]): Promise<SelectionSummary>;
  /** Takes every trace id of the list, top first. */
  reorder(ids: string[]): Promise<void>;
  remove(id: string): Promise<void>;
  setGroup(id: string, groupId: string | null): Promise<TraceSummary>;
  groups(): Promise<TraceGroup[]>;
  createGroup(name: string): Promise<TraceGroup>;
  renameGroup(id: string, name: string): Promise<TraceGroup>;
  /** The traces of the group stay, ungrouped. */
  removeGroup(id: string): Promise<void>;
}

export const api: TraceApi = {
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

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

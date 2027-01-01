import type { TraceImport } from "@map-trace/core/backup-import";
import type {
  AllTraces,
  SelectionSummary,
  Trace,
  TraceGroup,
  TraceInput,
  TraceSummary,
} from "@map-trace/core/types";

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

/** A trace as it was at one save. */
export interface SavedTrace extends Trace {
  /** Each save changes it, so the store can tell if somebody else saved the trace in the meantime. */
  version: number;
}

/** A trace that the list leaves out, because its stored data is damaged. */
export interface DamagedTrace {
  id: string;
  /** Null if the name is damaged too. */
  name: string | null;
  /** Only the owner can delete a trace. */
  isOwned: boolean;
}

/** What an import did until now. The account already had the skipped traces and groups. */
export interface ImportCounts {
  addedTraces: number;
  skippedTraces: number;
  addedGroups: number;
  skippedGroups: number;
}

/** The calls that the app makes to its trace store. A rejected promise has a message for the user. */
export interface TraceApi {
  list(): Promise<TraceSummary[]>;
  /** All traces with their points, and all groups, as they are on the server now. */
  loadAll(): Promise<AllTraces>;
  /** The traces that the last `list` or `loadAll` left out. */
  damagedTraces(): DamagedTrace[];
  get(id: string): Promise<SavedTrace>;
  create(trace: TraceInput): Promise<SavedTrace>;
  /** `opened` is the trace that the user started to edit. A newer saved version causes a TraceConflictError. */
  update(opened: Pick<SavedTrace, "id" | "version">, trace: TraceInput): Promise<SavedTrace>;
  setColor(id: string, color: string): Promise<TraceSummary>;
  /** With null, the section uses the color of its trace. */
  setSectionColor(traceId: string, sectionId: string, color: string | null): Promise<TraceSummary>;
  /** The ids can name traces and sections. An id that matches nothing is ignored. */
  summarize(ids: string[]): Promise<SelectionSummary>;
  /** Takes every trace id of the list, top first. */
  reorder(ids: string[]): Promise<void>;
  /** Also deletes a damaged trace. */
  remove(id: string): Promise<void>;
  setGroup(id: string, groupId: string | null): Promise<TraceSummary>;
  groups(): Promise<TraceGroup[]>;
  createGroup(name: string): Promise<TraceGroup>;
  renameGroup(id: string, name: string): Promise<TraceGroup>;
  /** The traces of the group stay, ungrouped. */
  removeGroup(id: string): Promise<void>;
  /**
   * Adds the traces and groups that the account does not have, and changes no others. After a failure, another import of
   * the same data adds the rest. The version without login has no import.
   */
  importTraces?(data: TraceImport, onProgress: (counts: ImportCounts) => void): Promise<ImportCounts>;
}

/** The HTTP API has no versions. The last save wins. */
const HTTP_VERSION = 0;

async function callForTrace(method: string, url: string, body?: unknown): Promise<SavedTrace> {
  return { ...(await call<Trace>(method, url, body)), version: HTTP_VERSION };
}

export const api: TraceApi = {
  list: () => call<TraceSummary[]>("GET", "/api/traces"),
  loadAll: async () => {
    const [summaries, groups] = await Promise.all([api.list(), api.groups()]);
    return { traces: await Promise.all(summaries.map(({ id }) => api.get(id))), groups };
  },
  damagedTraces: () => [],
  get: (id) => callForTrace("GET", `/api/traces/${id}`),
  create: (trace) => callForTrace("POST", "/api/traces", trace),
  update: ({ id }, trace) => callForTrace("PUT", `/api/traces/${id}`, trace),
  setColor: (id: string, color: string) => call<TraceSummary>("PATCH", `/api/traces/${id}`, { color }),
  setSectionColor: (traceId, sectionId, color) =>
    call<TraceSummary>("PATCH", `/api/traces/${traceId}/sections/${sectionId}`, { color }),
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

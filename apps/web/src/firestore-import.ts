import type { UserView } from "@map-trace/core";
import type { ImportedTrace, TraceImport } from "@map-trace/core/backup-import";
import type { ImportCounts } from "./api.ts";
import { REJECTED_MESSAGE } from "./firestore-errors.ts";
import { TraceStoreError } from "./store-errors.ts";

export enum CreateResult {
  Added = "added",
  /** The account can see a trace with this id, for example because a different tab added it. */
  Exists = "exists",
  /** The rules reject the id. A trace of a different account has it. */
  Rejected = "rejected",
}

/** The writes of an import. Each one is complete or has no effect. */
export interface ImportTarget {
  uid: string;
  hasTrace(id: string): boolean;
  /** False if the group exists. */
  createGroup(group: TraceImport["groups"][number]): Promise<boolean>;
  changeView(change: (view: UserView) => UserView): Promise<void>;
  createTrace(id: string, trace: ImportedTrace): Promise<CreateResult>;
}

/**
 * The id for a trace whose own id belongs to a different account. The same account and file always give the same id, so
 * a second import finds the trace.
 */
export async function deriveTraceId(uid: string, fileId: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${uid}/${fileId}`));
  const hex = [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join(
    "-",
  );
}

export interface PlacedTrace {
  /** The id for the next write. */
  id: string;
  /** The other id that the trace can have. An earlier import that stopped can have used it. */
  otherId: string;
  groupId: string | null;
}

/**
 * Puts traces into their groups, and above the traces that have a place. A trace that has a place keeps it, because an
 * earlier import that stopped gave it that place.
 */
export function placeImportedTraces(view: UserView, traces: PlacedTrace[]): UserView {
  const newIds = new Map(traces.map(({ id, otherId }) => [otherId, id]));
  const placed = view.order.map((id) => newIds.get(id) ?? id);
  const placedIds = new Set(placed);
  const missing = traces.map(({ id }) => id).filter((id) => !placedIds.has(id));
  const groupOf = new Map(Object.entries(view.groupOf));
  for (const { id, otherId, groupId } of traces) {
    groupOf.delete(otherId);
    if (groupId === null) groupOf.delete(id);
    else groupOf.set(id, groupId);
  }
  return { order: [...new Set([...missing, ...placed])], groupOf: Object.fromEntries(groupOf) };
}

/**
 * Adds the traces and groups that the account does not have. It changes nothing that exists. The groups and the places
 * come first, so each added trace is complete, also if the import stops later. The next import adds the rest.
 */
export async function importTraces(
  { groups, traces }: TraceImport,
  target: ImportTarget,
  onProgress: (counts: ImportCounts) => void,
): Promise<ImportCounts> {
  const counts: ImportCounts = { addedTraces: 0, skippedTraces: 0, addedGroups: 0, skippedGroups: 0 };
  const count = (field: keyof ImportCounts) => {
    counts[field]++;
    onProgress({ ...counts });
  };

  for (const group of groups) count((await target.createGroup(group)) ? "addedGroups" : "skippedGroups");

  const candidates = await Promise.all(
    traces.map(async (trace) => ({
      trace,
      id: trace.id,
      otherId: await deriveTraceId(target.uid, trace.id),
    })),
  );
  const missing = candidates.filter(({ id, otherId }) => {
    const exists = target.hasTrace(id) || target.hasTrace(otherId);
    if (exists) count("skippedTraces");
    return !exists;
  });
  /** Gives the traces whose id the rules rejected. */
  const addTraces = async (added: typeof candidates): Promise<typeof candidates> => {
    if (added.length === 0) return [];
    const places = added.map(({ id, otherId, trace: { groupId } }) => ({ id, otherId, groupId }));
    await target.changeView((view) => placeImportedTraces(view, places));
    const rejected: typeof candidates = [];
    for (const item of added) {
      const result = await target.createTrace(item.id, item.trace);
      if (result === CreateResult.Rejected) rejected.push(item);
      else count(result === CreateResult.Added ? "addedTraces" : "skippedTraces");
    }
    return rejected;
  };
  const rejected = await addTraces(missing);
  const rejectedAgain = await addTraces(
    rejected.map(({ trace, id, otherId }) => ({ trace, id: otherId, otherId: id })),
  );
  if (rejectedAgain.length > 0) throw new TraceStoreError(REJECTED_MESSAGE);
  return counts;
}

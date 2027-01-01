import {
  assertColor,
  assertName,
  buildNewTrace,
  buildTraceUpdate,
  type LoadedGroup,
  type LoadedTrace,
  parseStoredGroup,
  parseStoredTrace,
  parseStoredUserView,
  placeTraces,
  StoredDataError,
  summarizeSelection,
  type TracePlacement,
  toStoredSections,
  toStoredTraceContent,
  toTrace,
  toTraceGroup,
  toTraceSummary,
  type UserView,
} from "@map-trace/core";
import type { ImportedTrace, TraceImport } from "@map-trace/core/backup-import";
import {
  collection,
  type DocumentReference,
  type DocumentSnapshot,
  doc,
  type Firestore,
  getDoc,
  getDocs,
  or,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  type Transaction,
  updateDoc,
  where,
} from "firebase/firestore/lite";
import type {
  AllTraces,
  DamagedTrace,
  ImportCounts,
  SavedTrace,
  SelectionSummary,
  TraceApi,
  TraceGroup,
  TraceInput,
  TraceSummary,
} from "./api.ts";
import { isRejection, REJECTED_MESSAGE, toUserError } from "./firestore-errors.ts";
import { CreateResult, importTraces } from "./firestore-import.ts";
import { TraceConflictError, TraceStoreError } from "./store-errors.ts";

const SECOND_MS = 1000;
/** `list` and `groups` read everything again after this time. */
export const LIST_MAX_AGE_MS = 300 * SECOND_MS;
/** `get` reads the trace again after this time, so the user does not start to edit an old version. */
export const TRACE_MAX_AGE_MS = 30 * SECOND_MS;

const TRACE_NOT_FOUND = "Trace not found";
const SECTION_NOT_FOUND = "Section not found";
const GROUP_NOT_FOUND = "Group not found";

export interface FirestoreApiOptions {
  db: Firestore;
  user: { uid: string; email: string };
  /** The current time in milliseconds. */
  now?: () => number;
}

interface CachedTrace {
  /** As stored. In a damaged document, each value can be anything. */
  stored: { version: unknown; owner: unknown; name: unknown };
  /** Null for a damaged document. */
  trace: LoadedTrace | null;
  readAt: number;
}

enum TraceAction {
  /** Every role can do this, because the place in the list belongs to the person. */
  Place = "place",
  Edit = "edit",
  Delete = "delete",
}

interface TraceAttempt {
  id: string;
  action: TraceAction;
  /** The version that the user opened, for a change that needs it. */
  openedVersion?: number;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function parseOrNull<T>(parse: () => T): T | null {
  try {
    return parse();
  } catch (err) {
    if (err instanceof StoredDataError) return null;
    throw err;
  }
}

/** A person without a placement document, or with a bad one, has no custom order and no grouped traces. */
function readUserView(snapshot: DocumentSnapshot): UserView {
  const view = snapshot.exists() ? parseOrNull(() => parseStoredUserView(snapshot.data())) : null;
  return view ?? { order: [], groupOf: {} };
}

const keepGroups = (view: UserView, isKept: (traceId: string, groupId: string) => boolean) =>
  Object.fromEntries(Object.entries(view.groupOf).filter(([traceId, groupId]) => isKept(traceId, groupId)));

class FirestoreTraceStore implements TraceApi {
  readonly #db: Firestore;
  readonly #uid: string;
  readonly #email: string;
  readonly #now: () => number;

  #loadedAt: number | null = null;
  #traces = new Map<string, CachedTrace>();
  #groups = new Map<string, LoadedGroup>();
  #view: UserView = { order: [], groupOf: {} };
  #lastTask: Promise<unknown> = Promise.resolve();

  constructor({ db, user, now = Date.now }: FirestoreApiOptions) {
    this.#db = db;
    this.#uid = user.uid;
    // The rules compare lowercase addresses.
    this.#email = user.email.toLowerCase();
    this.#now = now;
  }

  // ---------- Reads ----------

  list(): Promise<TraceSummary[]> {
    return this.#runInTurn(async () => {
      await this.#loadIfOlderThan(LIST_MAX_AGE_MS);
      const placements = this.#placeTraces();
      return this.#listLoaded()
        .map(([id, trace]) => toTraceSummary(id, trace, placements.get(id) as TracePlacement))
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    });
  }

  groups(): Promise<TraceGroup[]> {
    return this.#runInTurn(async () => {
      await this.#loadIfOlderThan(LIST_MAX_AGE_MS);
      return this.#listGroups();
    });
  }

  async get(id: string): Promise<SavedTrace> {
    await this.#runInTurn(() => this.#requireTrace(id));
    // Not in turn, so the app can read many selected traces at the same time.
    if (!this.#isFreshEnoughToOpen(id)) await this.#readTraceAgain(id);
    return this.#runInTurn(async () => this.#toAppTrace(id, await this.#requireTrace(id)));
  }

  summarize(ids: string[]): Promise<SelectionSummary> {
    return this.#runInTurn(async () => {
      await this.#loadIfOlderThan(Number.POSITIVE_INFINITY);
      return summarizeSelection(
        this.#listLoaded().map(([id, trace]) => ({ id, ...trace })),
        ids,
      );
    });
  }

  loadAll(): Promise<AllTraces> {
    return this.#runInTurn(async () => {
      await this.#load();
      return {
        traces: this.#listLoaded().map(([id, trace]) => this.#toAppTrace(id, trace)),
        groups: this.#listGroups(),
      };
    });
  }

  damagedTraces(): DamagedTrace[] {
    return [...this.#traces]
      .filter(([, { trace }]) => trace === null)
      .map(([id, { stored }]) => ({
        id,
        name: typeof stored.name === "string" && stored.name !== "" ? stored.name : null,
        isOwned: stored.owner === this.#uid,
      }));
  }

  // ---------- Changes of traces ----------

  create(input: TraceInput): Promise<SavedTrace> {
    return this.#runInTurn(async () => {
      await this.#loadIfOlderThan(Number.POSITIVE_INFINITY);
      const usedColors = this.#listLoaded().map(([, trace]) => trace.color);
      const content = buildNewTrace(structuredClone(input), { usedColors });
      const id = crypto.randomUUID();
      const access = this.#newAccess();
      const version = 1;
      await this.#write(() =>
        setDoc(this.#traceRef(id), {
          ...toStoredTraceContent(content),
          ...access,
          version,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      const savedAt = await this.#readServerTime(this.#traceRef(id), "createdAt");
      const trace = { ...content, ...access, version, createdAt: savedAt, updatedAt: savedAt };
      this.#remember(id, trace);
      return this.#toAppTrace(id, trace);
    });
  }

  update(
    { id, version: openedVersion }: Pick<SavedTrace, "id" | "version">,
    input: TraceInput,
  ): Promise<SavedTrace> {
    return this.#runInTurn(async () => {
      const saved = await this.#requireTrace(id);
      if (saved.version !== openedVersion) throw new TraceConflictError();
      const content = buildTraceUpdate(structuredClone(input), { saved });
      const version = openedVersion + 1;
      await this.#write(
        () =>
          updateDoc(this.#traceRef(id), {
            ...toStoredTraceContent(content),
            version,
            updatedAt: serverTimestamp(),
          }),
        { id, action: TraceAction.Edit, openedVersion },
      );
      const updatedAt = await this.#readServerTime(this.#traceRef(id), "updatedAt", version);
      const trace = { ...saved, ...content, version, updatedAt };
      this.#remember(id, trace);
      return this.#toAppTrace(id, trace);
    });
  }

  setColor(id: string, color: string): Promise<TraceSummary> {
    return this.#runInTurn(async () => {
      assertColor(color);
      await this.#requireTrace(id);
      const before = await this.#transact(
        async (transaction) => {
          const snapshot = await this.#getIn(transaction, this.#traceRef(id));
          const current = this.#parseIfChanged(id, snapshot).trace;
          if (!current) throw this.#badDataError();
          transaction.update(snapshot.ref, { color: color.toLowerCase(), version: current.version + 1 });
          return current;
        },
        { id, action: TraceAction.Edit },
      );
      const trace = { ...before, color: color.toLowerCase(), version: before.version + 1 };
      this.#remember(id, trace);
      return this.#toAppSummary(id, trace);
    });
  }

  setSectionColor(traceId: string, sectionId: string, color: string | null): Promise<TraceSummary> {
    return this.#runInTurn(async () => {
      if (color !== null) assertColor(color);
      await this.#requireTrace(traceId);
      const changed = await this.#transact(
        async (transaction) => {
          const snapshot = await this.#getIn(transaction, this.#traceRef(traceId));
          const current = this.#parseIfChanged(traceId, snapshot).trace;
          if (!current) throw this.#badDataError();
          if (!current.sections.some((s) => s.id === sectionId)) throw new TraceStoreError(SECTION_NOT_FOUND);
          const sections = current.sections.map((s) =>
            s.id === sectionId ? { ...s, color: color?.toLowerCase() ?? null } : s,
          );
          const version = current.version + 1;
          // The rules accept a change of the sections only with a new updatedAt.
          transaction.update(snapshot.ref, {
            sections: toStoredSections(sections),
            version,
            updatedAt: serverTimestamp(),
          });
          return { ...current, sections, version };
        },
        { id: traceId, action: TraceAction.Edit },
      );
      const updatedAt = await this.#readServerTime(this.#traceRef(traceId), "updatedAt", changed.version);
      const trace = { ...changed, updatedAt };
      this.#remember(traceId, trace);
      return this.#toAppSummary(traceId, trace);
    });
  }

  remove(id: string): Promise<void> {
    return this.#runInTurn(async () => {
      await this.#requireCached(id);
      this.#view = await this.#transact(
        async (transaction) => {
          const view = readUserView(await this.#getIn(transaction, this.#userRef()));
          const next = {
            order: view.order.filter((other) => other !== id),
            groupOf: keepGroups(view, (traceId) => traceId !== id),
          };
          transaction.delete(this.#traceRef(id)).set(this.#userRef(), next);
          return next;
        },
        { id, action: TraceAction.Delete },
      );
      this.#traces.delete(id);
    });
  }

  // ---------- Changes of the order and the groups ----------

  reorder(ids: string[]): Promise<void> {
    return this.#runInTurn(async () => {
      this.#view = await this.#transact(async (transaction) => {
        const view = readUserView(await this.#getIn(transaction, this.#userRef()));
        // An id that this tab does not know can belong to a trace that a different tab placed.
        const next = { ...view, order: [...new Set([...ids, ...view.order])] };
        transaction.set(this.#userRef(), next);
        return next;
      });
    });
  }

  setGroup(id: string, groupId: string | null): Promise<TraceSummary> {
    return this.#runInTurn(async () => {
      await this.#requireTrace(id);
      this.#view = await this.#transact(
        async (transaction) => {
          // The read of the trace fails if a different tab deleted it.
          const [user, group] = await Promise.all([
            this.#getIn(transaction, this.#userRef()),
            groupId === null ? null : this.#getIn(transaction, this.#groupRef(groupId)),
            this.#getIn(transaction, this.#traceRef(id)),
          ]);
          if (group && !group.exists()) throw new TraceStoreError(GROUP_NOT_FOUND);
          const view = readUserView(user);
          const others = keepGroups(view, (traceId) => traceId !== id);
          const next = { ...view, groupOf: groupId === null ? others : { ...others, [id]: groupId } };
          transaction.set(this.#userRef(), next);
          return next;
        },
        { id, action: TraceAction.Place },
      );
      return this.#toAppSummary(id, await this.#requireTrace(id));
    });
  }

  createGroup(name: string): Promise<TraceGroup> {
    return this.#runInTurn(async () => {
      assertName(name);
      const id = crypto.randomUUID();
      const ref = this.#groupRef(id);
      await this.#write(() => setDoc(ref, { name, createdAt: serverTimestamp() }));
      const group = { name, createdAt: await this.#readServerTime(ref, "createdAt") };
      this.#groups.set(id, group);
      return toTraceGroup(id, group);
    });
  }

  renameGroup(id: string, name: string): Promise<TraceGroup> {
    return this.#runInTurn(async () => {
      assertName(name);
      const group = await this.#transact(async (transaction) => {
        const snapshot = await this.#getIn(transaction, this.#groupRef(id));
        if (!snapshot.exists()) throw new TraceStoreError(GROUP_NOT_FOUND);
        transaction.update(snapshot.ref, { name });
        return { ...parseStoredGroup(snapshot.data(), id), name };
      });
      this.#groups.set(id, group);
      return toTraceGroup(id, group);
    });
  }

  removeGroup(id: string): Promise<void> {
    return this.#runInTurn(async () => {
      this.#view = await this.#transact(async (transaction) => {
        const [user, group] = await Promise.all([
          this.#getIn(transaction, this.#userRef()),
          this.#getIn(transaction, this.#groupRef(id)),
        ]);
        if (!group.exists()) throw new TraceStoreError(GROUP_NOT_FOUND);
        const view = readUserView(user);
        const next = { ...view, groupOf: keepGroups(view, (_, groupId) => groupId !== id) };
        transaction.delete(group.ref).set(this.#userRef(), next);
        return next;
      });
      this.#groups.delete(id);
    });
  }

  // ---------- Import ----------

  /** Each write is a turn of its own, so the app can still answer other calls during a long import. */
  async importTraces(data: TraceImport, onProgress: (counts: ImportCounts) => void): Promise<ImportCounts> {
    try {
      await this.#runInTurn(() => this.#load());
      return await importTraces(
        data,
        {
          uid: this.#uid,
          hasTrace: (id) => this.#traces.has(id),
          createGroup: (group) => this.#runInTurn(() => this.#importGroup(group)),
          changeView: (change) => this.#runInTurn(() => this.#changeView(change)),
          createTrace: (id, trace) => this.#runInTurn(() => this.#importTrace(id, trace)),
        },
        onProgress,
      );
    } catch (err) {
      // A write can be done although its answer did not arrive, so the memory can be wrong.
      this.#loadedAt = null;
      throw err;
    }
  }

  async #importGroup({ id, name, createdAt }: TraceGroup): Promise<boolean> {
    const isAdded = await this.#transact(async (transaction) => {
      const snapshot = await this.#getIn(transaction, this.#groupRef(id));
      if (snapshot.exists()) return false;
      transaction.set(snapshot.ref, { name, createdAt: Timestamp.fromDate(new Date(createdAt)) });
      return true;
    });
    if (isAdded) this.#groups.set(id, { name, createdAt });
    return isAdded;
  }

  async #changeView(change: (view: UserView) => UserView): Promise<void> {
    this.#view = await this.#transact(async (transaction) => {
      const next = change(readUserView(await this.#getIn(transaction, this.#userRef())));
      transaction.set(this.#userRef(), next);
      return next;
    });
  }

  /** The rules accept version 1 only for a new document, so this write cannot replace a trace. */
  async #importTrace(id: string, { content, createdAt, updatedAt }: ImportedTrace): Promise<CreateResult> {
    const access = this.#newAccess();
    const version = 1;
    try {
      await setDoc(this.#traceRef(id), {
        ...toStoredTraceContent(content),
        ...access,
        version,
        createdAt: Timestamp.fromDate(new Date(createdAt)),
        updatedAt: Timestamp.fromDate(new Date(updatedAt)),
      });
    } catch (err) {
      if (!isRejection(err)) throw toUserError(err);
      return (await this.#canRead(id)) ? CreateResult.Exists : CreateResult.Rejected;
    }
    this.#remember(id, { ...content, ...access, version, createdAt, updatedAt });
    return CreateResult.Added;
  }

  async #canRead(id: string): Promise<boolean> {
    try {
      const snapshot = await getDoc(this.#traceRef(id));
      if (snapshot.exists()) this.#traces.set(id, this.#parseIfChanged(id, snapshot));
      return snapshot.exists();
    } catch (err) {
      if (isRejection(err)) return false;
      throw toUserError(err);
    }
  }

  // ---------- Memory ----------

  /** Runs one task at a time, so a slow load cannot replace the result of a newer change. */
  #runInTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#lastTask.then(task);
    this.#lastTask = result.catch(() => {});
    return result;
  }

  async #loadIfOlderThan(maxAgeMs: number): Promise<void> {
    if (this.#loadedAt === null || this.#now() - this.#loadedAt > maxAgeMs) await this.#load();
  }

  async #load(): Promise<void> {
    const visibleTraces = query(
      collection(this.#db, "traces"),
      or(
        where("owner", "==", this.#uid),
        where("managers", "array-contains", this.#email),
        where("editors", "array-contains", this.#email),
        where("readers", "array-contains", this.#email),
      ),
    );
    const [traces, user, groups] = await Promise.all([
      getDocs(visibleTraces),
      getDoc(this.#userRef()),
      getDocs(collection(this.#userRef(), "groups")),
    ]).catch((err) => {
      throw toUserError(err);
    });
    this.#traces = new Map(
      traces.docs.map((snapshot) => [snapshot.id, this.#parseIfChanged(snapshot.id, snapshot)]),
    );
    this.#groups = new Map(
      groups.docs.flatMap((snapshot) => {
        const group = parseOrNull(() => parseStoredGroup(snapshot.data()));
        return group ? [[snapshot.id, group]] : [];
      }),
    );
    this.#view = readUserView(user);
    this.#loadedAt = this.#now();
  }

  /** The cost of a parse grows with the square of the point count, so a version is parsed only once. */
  #parseIfChanged(id: string, snapshot: DocumentSnapshot): CachedTrace {
    const readAt = this.#now();
    const data = snapshot.data();
    const stored = { version: data?.version, owner: data?.owner, name: data?.name };
    const cached = this.#traces.get(id);
    if (cached && cached.stored.version === stored.version) return { ...cached, readAt };
    return { stored, trace: parseOrNull(() => parseStoredTrace(data, id)), readAt };
  }

  #isFreshEnoughToOpen(id: string): boolean {
    const cached = this.#traces.get(id);
    return cached !== undefined && this.#now() - cached.readAt <= TRACE_MAX_AGE_MS;
  }

  async #readTraceAgain(id: string): Promise<void> {
    try {
      const read = this.#parseIfChanged(id, await getDoc(this.#traceRef(id)));
      const cached = this.#traces.get(id);
      // A change in this tab can finish during the read, and the read then has the older version.
      const isOlder = cached?.trace && read.trace && read.trace.version < cached.trace.version;
      if (cached && !isOlder) this.#traces.set(id, read);
    } catch (err) {
      if (!isRejection(err)) throw toUserError(err);
      // The trace is deleted or not shared any more. The new list shows it.
      await this.#runInTurn(() => this.#load());
    }
  }

  /** The trace from memory, also a damaged one. An unknown id can belong to a new trace, so it causes a load. */
  async #requireCached(id: string): Promise<CachedTrace> {
    if (!this.#traces.has(id)) await this.#load();
    const cached = this.#traces.get(id);
    if (!cached) throw new TraceStoreError(TRACE_NOT_FOUND);
    return cached;
  }

  async #requireTrace(id: string): Promise<LoadedTrace> {
    const { trace } = await this.#requireCached(id);
    if (!trace) throw this.#badDataError();
    return trace;
  }

  #badDataError(options?: ErrorOptions) {
    return new TraceStoreError("The stored data of this trace is damaged.", options);
  }

  #remember(id: string, trace: LoadedTrace): void {
    this.#traces.set(id, { stored: trace, trace, readAt: this.#now() });
  }

  #listLoaded(): [string, LoadedTrace][] {
    return [...this.#traces].flatMap(([id, { trace }]) => (trace ? [[id, trace]] : []));
  }

  #listGroups(): TraceGroup[] {
    return [...this.#groups]
      .map(([id, group]) => toTraceGroup(id, group))
      .sort((a, b) => byText(a.name.toLowerCase(), b.name.toLowerCase()) || byText(a.id, b.id));
  }

  #placeTraces(): Map<string, TracePlacement> {
    return placeTraces({
      traces: this.#listLoaded().map(([id, { createdAt }]) => ({ id, createdAt })),
      view: this.#view,
      groupIds: this.#groups.keys(),
    });
  }

  /** A copy, because the editor changes the points in place. */
  #toAppTrace(id: string, trace: LoadedTrace): SavedTrace {
    const placement = this.#placeTraces().get(id) as TracePlacement;
    return structuredClone({ ...toTrace(id, trace, placement), version: trace.version });
  }

  #toAppSummary(id: string, trace: LoadedTrace): TraceSummary {
    return toTraceSummary(id, trace, this.#placeTraces().get(id) as TracePlacement);
  }

  // ---------- Firestore ----------

  #newAccess() {
    return { owner: this.#uid, managers: [], editors: [], readers: [] };
  }

  #traceRef(id: string): DocumentReference {
    return doc(this.#db, "traces", id);
  }

  #userRef(): DocumentReference {
    return doc(this.#db, "users", this.#uid);
  }

  #groupRef(id: string): DocumentReference {
    return doc(this.#userRef(), "groups", id);
  }

  async #write<T>(send: () => Promise<T>, attempt?: TraceAttempt): Promise<T> {
    try {
      return await send();
    } catch (err) {
      throw await this.#explainFailure(err, attempt);
    }
  }

  #transact<T>(change: (transaction: Transaction) => Promise<T>, attempt?: TraceAttempt): Promise<T> {
    return this.#write(() => runTransaction(this.#db, change), attempt);
  }

  /** Firestore tries a transaction again for about 8 seconds if there is no network. A user error stops it at once. */
  async #getIn(transaction: Transaction, ref: DocumentReference): Promise<DocumentSnapshot> {
    try {
      return await transaction.get(ref);
    } catch (err) {
      throw isRejection(err) ? err : toUserError(err);
    }
  }

  /**
   * The rules give the same error for a conflict, a missing role, and a deleted trace, and a read of a deleted trace
   * is denied too. Only the list shows which one it is.
   */
  async #explainFailure(err: unknown, attempt?: TraceAttempt): Promise<unknown> {
    if (!isRejection(err)) return toUserError(err);
    const options = { cause: err };
    try {
      await this.#load();
    } catch (loadError) {
      return loadError;
    }
    if (!attempt) return new TraceStoreError(REJECTED_MESSAGE, options);
    const { id, action, openedVersion } = attempt;
    const cached = this.#traces.get(id);
    if (!cached) return new TraceStoreError(TRACE_NOT_FOUND, options);
    if (action === TraceAction.Delete && cached.stored.owner !== this.#uid) {
      return new TraceStoreError("Only the owner can delete this trace.", options);
    }
    const { trace } = cached;
    if (!trace) return this.#badDataError(options);
    if (action === TraceAction.Edit && !this.#canEdit(trace)) {
      return new TraceStoreError("You can view this trace, but you cannot change it.", options);
    }
    if (openedVersion !== undefined && trace.version !== openedVersion) {
      return new TraceConflictError(options);
    }
    return new TraceStoreError(REJECTED_MESSAGE, options);
  }

  #canEdit({ owner, managers, editors }: LoadedTrace): boolean {
    return owner === this.#uid || managers.includes(this.#email) || editors.includes(this.#email);
  }

  /**
   * The time that the server gave to a document that this tab wrote. The save is already done, so a failed read gives
   * the local time. If a newer version is there, the time belongs to a different save.
   */
  async #readServerTime(ref: DocumentReference, field: string, version?: number): Promise<string> {
    const localTime = new Date(this.#now()).toISOString();
    const data = await getDoc(ref).then(
      (snapshot) => snapshot.data(),
      () => undefined,
    );
    const time: unknown = data?.[field];
    const isOwnSave = version === undefined || data?.version === version;
    return isOwnSave && time instanceof Timestamp ? time.toDate().toISOString() : localTime;
  }
}

/** Keeps traces in Firestore, for one logged-in user. Creates no connection until the first call. */
export function createFirestoreApi(options: FirestoreApiOptions): TraceApi {
  return new FirestoreTraceStore(options);
}

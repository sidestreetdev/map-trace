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
  toStoredTraceContent,
  toTrace,
  toTraceGroup,
  toTraceSummary,
  type UserView,
} from "@map-trace/core";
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
import type { SelectionSummary, Trace, TraceApi, TraceGroup, TraceInput, TraceSummary } from "./api.ts";
import {
  isRejection,
  REJECTED_MESSAGE,
  TraceConflictError,
  TraceStoreError,
  toUserError,
} from "./firestore-errors.ts";

const SECOND_MS = 1000;
/** `list` and `groups` read everything again after this time. */
export const LIST_MAX_AGE_MS = 300 * SECOND_MS;
/** `get` reads the trace again after this time, so the user does not start to edit an old version. */
export const TRACE_MAX_AGE_MS = 30 * SECOND_MS;
/**
 * The app calls `get` a second time directly after it opens a trace, to draw the selection. That call must not give a
 * newer version than the one in the editor, because the next save would then replace the newer version.
 */
const REPEATED_GET_MAX_AGE_MS = 2 * TRACE_MAX_AGE_MS;

const TRACE_NOT_FOUND = "Trace not found";
const GROUP_NOT_FOUND = "Group not found";

export interface FirestoreApiOptions {
  db: Firestore;
  user: { uid: string; email: string };
  /** The current time in milliseconds. */
  now?: () => number;
}

export interface FirestoreApi extends TraceApi {
  /** The ids of the traces that the list leaves out because their stored data is bad. */
  skippedTraceIds(): string[];
}

interface CachedTrace {
  /** As stored. It can be anything in a bad document. */
  version: unknown;
  /** Null for a bad document. */
  trace: LoadedTrace | null;
  readAt: number;
}

interface OpenedTrace {
  version: number;
  openedAt: number;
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

class FirestoreTraceStore implements FirestoreApi {
  readonly #db: Firestore;
  readonly #uid: string;
  readonly #email: string;
  readonly #now: () => number;

  #loadedAt: number | null = null;
  #traces = new Map<string, CachedTrace>();
  #groups = new Map<string, LoadedGroup>();
  #view: UserView = { order: [], groupOf: {} };
  readonly #opened = new Map<string, OpenedTrace>();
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
      return [...this.#groups]
        .map(([id, group]) => toTraceGroup(id, group))
        .sort((a, b) => byText(a.name.toLowerCase(), b.name.toLowerCase()) || byText(a.id, b.id));
    });
  }

  async get(id: string): Promise<Trace> {
    await this.#runInTurn(() => this.#requireTrace(id));
    // Not in turn, so the app can read many selected traces at the same time.
    if (!this.#isFreshEnoughToOpen(id)) await this.#readTraceAgain(id);
    return this.#runInTurn(async () => {
      const trace = await this.#requireTrace(id);
      this.#markOpened(id, trace.version);
      return this.#toAppTrace(id, trace);
    });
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

  skippedTraceIds(): string[] {
    return [...this.#traces].flatMap(([id, { trace }]) => (trace ? [] : [id]));
  }

  // ---------- Changes of traces ----------

  create(input: TraceInput): Promise<Trace> {
    return this.#runInTurn(async () => {
      await this.#loadIfOlderThan(Number.POSITIVE_INFINITY);
      const usedColors = this.#listLoaded().map(([, trace]) => trace.color);
      const content = buildNewTrace(structuredClone(input), { usedColors });
      const id = crypto.randomUUID();
      const access = { owner: this.#uid, managers: [], editors: [], readers: [] };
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
      this.#markOpened(id, version);
      return this.#toAppTrace(id, trace);
    });
  }

  update(id: string, input: TraceInput): Promise<Trace> {
    return this.#runInTurn(async () => {
      const saved = await this.#requireTrace(id);
      const openedVersion = this.#opened.get(id)?.version ?? saved.version;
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
      this.#markOpened(id, version);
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
      // The new color replaces no edit, so a trace that is open in this tab can still be saved. If a different save
      // came first, the opened version is older than `before`, and the conflict stays.
      const opened = this.#opened.get(id);
      if (opened?.version === before.version) opened.version = trace.version;
      return this.#toAppSummary(id, trace);
    });
  }

  remove(id: string): Promise<void> {
    return this.#runInTurn(async () => {
      await this.#requireTrace(id);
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
      this.#opened.delete(id);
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
    const version: unknown = data?.version;
    const cached = this.#traces.get(id);
    if (cached && cached.version === version) return { ...cached, readAt };
    return { version, trace: parseOrNull(() => parseStoredTrace(data, id)), readAt };
  }

  #isFreshEnoughToOpen(id: string): boolean {
    const now = this.#now();
    const opened = this.#opened.get(id);
    const isRepeated = opened !== undefined && now - opened.openedAt <= TRACE_MAX_AGE_MS;
    const maxAgeMs = isRepeated ? REPEATED_GET_MAX_AGE_MS : TRACE_MAX_AGE_MS;
    const cached = this.#traces.get(id);
    return cached !== undefined && now - cached.readAt <= maxAgeMs;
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

  /** The trace from memory. An unknown id can belong to a new trace, so it causes a load. */
  async #requireTrace(id: string): Promise<LoadedTrace> {
    if (!this.#traces.has(id)) await this.#load();
    const cached = this.#traces.get(id);
    if (!cached) throw new TraceStoreError(TRACE_NOT_FOUND);
    if (!cached.trace) throw this.#badDataError();
    return cached.trace;
  }

  #badDataError() {
    return new TraceStoreError("The stored data of this trace is damaged.");
  }

  #remember(id: string, trace: LoadedTrace): void {
    this.#traces.set(id, { version: trace.version, trace, readAt: this.#now() });
  }

  #markOpened(id: string, version: number): void {
    this.#opened.set(id, { version, openedAt: this.#now() });
  }

  #listLoaded(): [string, LoadedTrace][] {
    return [...this.#traces].flatMap(([id, { trace }]) => (trace ? [[id, trace]] : []));
  }

  #placeTraces(): Map<string, TracePlacement> {
    return placeTraces({
      traces: this.#listLoaded().map(([id, { createdAt }]) => ({ id, createdAt })),
      view: this.#view,
      groupIds: this.#groups.keys(),
    });
  }

  /** A copy, because the editor changes the points in place. */
  #toAppTrace(id: string, trace: LoadedTrace): Trace {
    return structuredClone(toTrace(id, trace, this.#placeTraces().get(id) as TracePlacement));
  }

  #toAppSummary(id: string, trace: LoadedTrace): TraceSummary {
    return toTraceSummary(id, trace, this.#placeTraces().get(id) as TracePlacement);
  }

  // ---------- Firestore ----------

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
    const trace = this.#traces.get(id)?.trace;
    if (!trace) return new TraceStoreError(TRACE_NOT_FOUND, options);
    if (action === TraceAction.Delete && trace.owner !== this.#uid) {
      return new TraceStoreError("Only the owner can delete this trace.", options);
    }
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
export function createFirestoreApi(options: FirestoreApiOptions): FirestoreApi {
  return new FirestoreTraceStore(options);
}

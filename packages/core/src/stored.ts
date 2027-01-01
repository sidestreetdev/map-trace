import { computeFaces, type LngLat, type Path } from "@map-trace/geo";
import {
  assertDividers,
  assertPaths,
  InvalidTraceError,
  isAmount,
  isAmountOrNull,
  isColor,
  isName,
  isPoint,
  isRecord,
} from "./input.ts";
import { measureTrace, type TraceContent } from "./save.ts";
import { findFaceOwners } from "./sections.ts";
import type { Section, Trace, TraceGroup, TraceSummary } from "./types.ts";

/** One document has bad data. Catch it for each document, so the other documents still load. */
export class StoredDataError extends Error {
  override readonly name = "StoredDataError";
  readonly field: string;
  readonly documentId: string | undefined;

  constructor({ field, reason, documentId }: { field: string; reason: string; documentId?: string }) {
    super(`Stored document${documentId ? ` ${documentId}` : ""} has a bad "${field}": ${reason}`);
    this.field = field;
    this.documentId = documentId;
  }
}

export interface StoredSection {
  id: string;
  name: string;
  /** Missing when the section uses the color of its trace. */
  color?: string;
  /** An object, because Firestore does not allow an array in an array. */
  anchor: { lng: number; lat: number };
  areaAcres: number;
  perimeterM: number;
}

/** The fields of `traces/{id}` that a save writes. The store adds the owner, roles, version, and timestamps. */
export interface StoredTraceContent {
  name: string;
  color: string;
  /** JSON text of `{ paths, dividers }`, because Firestore does not allow an array in an array. */
  geometry: string;
  isClosed: boolean;
  distanceM: number;
  areaAcres: number | null;
  sections: StoredSection[];
}

/** A checked `traces/{id}` document. */
export interface LoadedTrace extends TraceContent {
  owner: string;
  managers: string[];
  editors: string[];
  readers: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface LoadedGroup {
  name: string;
  createdAt: string;
}

/** A checked `users/{uid}` document. */
export interface UserView {
  /** Trace ids, top first. */
  order: string[];
  groupOf: Record<string, string>;
}

/** Where the list of one user shows a trace. */
export type TracePlacement = Pick<TraceSummary, "position" | "groupId">;

/** Reads the fields of one document and throws a StoredDataError that names the field and the document. */
class FieldReader {
  readonly #data: Record<string, unknown>;
  readonly #documentId: string | undefined;

  constructor(data: unknown, documentId: string | undefined) {
    this.#documentId = documentId;
    if (!isRecord(data)) this.fail("document", "It must be an object.");
    this.#data = data;
  }

  fail(field: string, reason: string): never {
    throw new StoredDataError({ field, reason, documentId: this.#documentId });
  }

  read<T>(field: string, isValid: (value: unknown) => value is T, expected: string): T {
    const value = this.#data[field];
    if (!isValid(value)) this.fail(field, `It must be ${expected}.`);
    return value;
  }

  readTimestamp(field: string): string {
    const date = this.read(field, isTimestamp, "a timestamp").toDate();
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) this.fail(field, "It must be a timestamp.");
    return date.toISOString();
  }
}

const isId = (value: unknown): value is string => typeof value === "string" && value !== "";
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
const isText = (value: unknown): value is string => typeof value === "string";
const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);
const isVersion = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 1;
const isTextMap = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every(isText);
/** The shape of a Firestore Timestamp, so this package needs no Firebase import. */
const isTimestamp = (value: unknown): value is { toDate(): Date } =>
  isRecord(value) && typeof value.toDate === "function";
const isStoredSection = (value: unknown): value is StoredSection =>
  isRecord(value) &&
  isId(value.id) &&
  isName(value.name) &&
  (value.color === undefined || isColor(value.color)) &&
  isRecord(value.anchor) &&
  isPoint([value.anchor.lng, value.anchor.lat]) &&
  isAmount(value.areaAcres) &&
  isAmount(value.perimeterM);
const isStoredSectionList = (value: unknown): value is StoredSection[] =>
  Array.isArray(value) && value.every(isStoredSection);

export const toStoredSections = (sections: Section[]): StoredSection[] =>
  sections.map(({ id, name, color, anchor: [lng, lat], areaAcres, perimeterM }) => ({
    id,
    name,
    ...(color === null ? {} : { color }),
    anchor: { lng, lat },
    areaAcres,
    perimeterM,
  }));

export function toStoredTraceContent(content: TraceContent): StoredTraceContent {
  const { name, color, paths, dividers, isClosed, distanceM, areaAcres, sections } = content;
  return {
    name,
    color,
    geometry: JSON.stringify({ paths, dividers }),
    isClosed,
    distanceM,
    areaAcres,
    sections: toStoredSections(sections),
  };
}

function parseGeometry(fields: FieldReader): { paths: Path[]; dividers: Path[]; isClosed: boolean } {
  const text = fields.read("geometry", isText, "JSON text");
  try {
    const geometry: unknown = JSON.parse(text);
    const { paths, dividers } = isRecord(geometry) ? geometry : {};
    assertPaths(paths);
    assertDividers(dividers);
    return { paths, dividers, isClosed: measureTrace(paths, dividers).isClosed };
  } catch (err) {
    if (err instanceof SyntaxError) return fields.fail("geometry", "It must be JSON text.");
    if (err instanceof InvalidTraceError) return fields.fail("geometry", err.message);
    throw err;
  }
}

/** Gives each stored section its ring back, from the faces of the geometry. */
function parseSections(fields: FieldReader, paths: Path[], dividers: Path[]): Section[] {
  const stored = fields.read("sections", isStoredSectionList, "a list of sections");
  if (new Set(stored.map((s) => s.id)).size !== stored.length) {
    fields.fail("sections", "Two sections have the same id.");
  }
  const faces = dividers.length ? computeFaces(paths[0] as Path, dividers) : [];
  const anchors = stored.map(({ anchor }): LngLat => [anchor.lng, anchor.lat]);
  const owners = findFaceOwners(faces, anchors);
  if (stored.length !== faces.length || owners.includes(null)) {
    fields.fail("sections", "The sections do not match the dividers.");
  }
  return stored.map(({ id, name, color, areaAcres, perimeterM }, i) => ({
    id,
    name,
    color: color ?? null,
    areaAcres,
    perimeterM,
    anchor: anchors[i] as LngLat,
    ring: faces[owners.indexOf(i)] as Path,
  }));
}

/**
 * Checks one `traces/{id}` document. Throws StoredDataError if a field is bad. The distance and the acres are not
 * compared with the geometry.
 *
 * Firestore gives null for a server timestamp that is not written yet. For a live listener, read the data with
 * `{ serverTimestamps: "estimate" }`.
 */
export function parseStoredTrace(data: unknown, id?: string): LoadedTrace {
  const fields = new FieldReader(data, id);
  const { paths, dividers, isClosed } = parseGeometry(fields);
  if (fields.read("isClosed", isBoolean, "true or false") !== isClosed) {
    fields.fail("isClosed", "It does not agree with the geometry.");
  }
  const areaAcres = fields.read("areaAcres", isAmountOrNull, "a number or null");
  if ((areaAcres !== null) !== isClosed) {
    fields.fail("areaAcres", "Only a closed trace has an area.");
  }
  return {
    owner: fields.read("owner", isId, "a user id"),
    managers: fields.read("managers", isTextList, "a list of text"),
    editors: fields.read("editors", isTextList, "a list of text"),
    readers: fields.read("readers", isTextList, "a list of text"),
    version: fields.read("version", isVersion, "a whole number from 1"),
    name: fields.read("name", isName, "a name"),
    color: fields.read("color", isColor, "a color like #1a2b3c"),
    paths,
    dividers,
    isClosed,
    distanceM: fields.read("distanceM", isAmount, "a number from 0"),
    areaAcres,
    sections: parseSections(fields, paths, dividers),
    createdAt: fields.readTimestamp("createdAt"),
    updatedAt: fields.readTimestamp("updatedAt"),
  };
}

export function toTrace(id: string, loaded: LoadedTrace, { position, groupId }: TracePlacement): Trace {
  const { name, color, paths, dividers, isClosed, distanceM, areaAcres, sections, createdAt, updatedAt } =
    loaded;
  return {
    id,
    name,
    color,
    groupId,
    isClosed,
    distanceM,
    areaAcres,
    position,
    createdAt,
    updatedAt,
    sections,
    paths,
    dividers,
  };
}

/** The list form of a trace: no points, and sections without anchors and rings. */
export function toTraceSummary(id: string, loaded: LoadedTrace, placement: TracePlacement): TraceSummary {
  const { paths: _paths, dividers: _dividers, sections, ...summary } = toTrace(id, loaded, placement);
  return {
    ...summary,
    sections: sections.map(({ id, name, color, areaAcres, perimeterM }) => ({
      id,
      name,
      color,
      areaAcres,
      perimeterM,
    })),
  };
}

/** Checks one `users/{uid}/groups/{id}` document. Throws StoredDataError if a field is bad. */
export function parseStoredGroup(data: unknown, id?: string): LoadedGroup {
  const fields = new FieldReader(data, id);
  return { name: fields.read("name", isName, "a name"), createdAt: fields.readTimestamp("createdAt") };
}

export function toTraceGroup(id: string, { name, createdAt }: LoadedGroup): TraceGroup {
  return { id, name, createdAt };
}

/** Checks one `users/{uid}` document. Throws StoredDataError if a field is bad. */
export function parseStoredUserView(data: unknown, id?: string): UserView {
  const fields = new FieldReader(data, id);
  return {
    order: fields.read("order", isTextList, "a list of trace ids"),
    groupOf: fields.read("groupOf", isTextMap, "a map from trace id to group id"),
  };
}

export interface PlaceTracesOptions {
  traces: { id: string; createdAt: string }[];
  view: UserView;
  groupIds: Iterable<string>;
}

/**
 * The position and group of each trace, by trace id. A trace that is not in the order goes above the ordered ones, the
 * newest first. A group id that matches no group reads as ungrouped, because a delete of a group does not clear it.
 */
export function placeTraces({ traces, view, groupIds }: PlaceTracesOptions): Map<string, TracePlacement> {
  const positions = new Map(view.order.map((id, i) => [id, i]));
  const unordered = traces
    .filter((t) => !positions.has(t.id))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.id < b.id ? -1 : 1));
  unordered.forEach((trace, i) => {
    positions.set(trace.id, i - unordered.length);
  });
  const groups = new Set(groupIds);
  const groupOf = new Map(Object.entries(view.groupOf));
  return new Map(
    traces.map(({ id }) => {
      const group = groupOf.get(id);
      const groupId = group !== undefined && groups.has(group) ? group : null;
      return [id, { position: positions.get(id) as number, groupId }];
    }),
  );
}

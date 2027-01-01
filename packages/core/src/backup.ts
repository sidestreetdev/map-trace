import type { LngLat, Path } from "@map-trace/geo";
import {
  assertColor,
  assertDividers,
  assertName,
  assertPaths,
  InvalidTraceError,
  isAmount,
  isAmountOrNull,
  isPoint,
  isRecord,
} from "./input.ts";
import type { AllTraces, TraceGroup } from "./types.ts";

const BACKUP_FORMAT = "map-trace-backup";
// Version 2 added the section colors. An app that does not know them would lose them, so it must reject the file.
const BACKUP_FORMAT_VERSION = 2;
const VERSION_WITHOUT_SECTION_COLORS = 1;

// An import of the largest file needs about 10,000 writes. The free plan of Firestore has 20,000 each day.
export const MAX_BACKUP_TRACES = 5000;
export const MAX_BACKUP_GROUPS = 5000;
export const MAX_BACKUP_BYTES = 20_000_000;
const MAX_LISTED_PROBLEMS = 20;

// The ids become document ids, so no other text is permitted.
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export interface BackupSection {
  name: string;
  /** Null when the section uses the color of its trace. */
  color: string | null;
  anchor: LngLat;
  areaAcres: number;
  perimeterM: number;
}

/** The lengths and areas are only for a comparison of two backups. */
export interface BackupTrace {
  id: string;
  name: string;
  color: string;
  groupId: string | null;
  createdAt: string;
  updatedAt: string;
  distanceM: number;
  areaAcres: number | null;
  paths: Path[];
  dividers: Path[];
  /** In creation order. */
  sections: BackupSection[];
}

export interface Backup {
  exportedAt: string;
  groups: TraceGroup[];
  /** In the custom order, top first. */
  traces: BackupTrace[];
}

/** The file is no usable backup. Each problem is a sentence for the user. */
export class InvalidBackupError extends Error {
  override readonly name = "InvalidBackupError";
  readonly problems: string[];

  constructor(problems: string[]) {
    const hiddenCount = problems.length - MAX_LISTED_PROBLEMS;
    const listed = problems.slice(0, MAX_LISTED_PROBLEMS);
    if (hiddenCount > 0) listed.push(`The file has ${hiddenCount} more problems.`);
    super(listed.join("\n"));
    this.problems = listed;
  }
}

export function buildBackup({ traces, groups }: AllTraces, exportedAt: Date): Backup {
  const groupIds = new Set(groups.map((g) => g.id));
  return {
    exportedAt: exportedAt.toISOString(),
    groups: groups.map(({ id, name, createdAt }) => ({ id, name, createdAt })),
    traces: [...traces]
      .sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1))
      .map((t) => ({
        id: t.id,
        name: t.name,
        color: t.color,
        // The HTTP version reads the groups and the traces separately, so a group can be deleted in between.
        groupId: t.groupId !== null && groupIds.has(t.groupId) ? t.groupId : null,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        distanceM: t.distanceM,
        areaAcres: t.areaAcres,
        paths: t.paths,
        dividers: t.dividers,
        sections: t.sections.map(({ name, color, anchor, areaAcres, perimeterM }) => ({
          name,
          color,
          anchor,
          areaAcres,
          perimeterM,
        })),
      })),
  };
}

function findLimitProblem(
  backup: { traces: unknown[]; groups: unknown[] },
  byteCount: number,
): string | null {
  if (byteCount > MAX_BACKUP_BYTES) {
    return `The backup is larger than ${MAX_BACKUP_BYTES / 1_000_000} MB.`;
  }
  if (backup.traces.length > MAX_BACKUP_TRACES)
    return `The backup has more than ${MAX_BACKUP_TRACES} traces.`;
  if (backup.groups.length > MAX_BACKUP_GROUPS)
    return `The backup has more than ${MAX_BACKUP_GROUPS} groups.`;
  return null;
}

const countBytes = (text: string) => new TextEncoder().encode(text).length;

/** Lets the app reject a file before it reads the file into memory. Throws InvalidBackupError. */
export function assertBackupSize(byteCount: number): void {
  const problem = findLimitProblem({ traces: [], groups: [] }, byteCount);
  if (problem) throw new InvalidBackupError([problem]);
}

/** Throws InvalidBackupError if the backup is too large to import again. */
export function toBackupText(backup: Backup): string {
  const text = JSON.stringify({ format: BACKUP_FORMAT, formatVersion: BACKUP_FORMAT_VERSION, ...backup });
  const problem = findLimitProblem(backup, countBytes(text));
  if (problem) throw new InvalidBackupError([problem]);
  return text;
}

function assertThat(isValid: boolean, message: string): asserts isValid {
  if (!isValid) throw new InvalidTraceError(message);
}

const isIsoDate = (value: unknown): value is string =>
  typeof value === "string" && ISO_DATE.test(value) && !Number.isNaN(Date.parse(value));

const assertDate = (value: unknown, field: string) =>
  assertThat(isIsoDate(value), `"${field}" must be a date like 2026-01-31T12:00:00.000Z.`);

/** Runs every check, so the user sees all problems at once. */
function collectProblems(label: string, checks: (() => void)[]): string[] {
  return checks.flatMap((check) => {
    try {
      check();
      return [];
    } catch (err) {
      if (err instanceof InvalidTraceError) return [`${label}: ${err.message}`];
      throw err;
    }
  });
}

export const traceLabel = (name: string) => `Trace "${name}"`;

function labelOf(kind: string, item: unknown, index: number): string {
  const name = isRecord(item) ? item.name : undefined;
  return typeof name === "string" && name !== "" ? `${kind} "${name.slice(0, 200)}"` : `${kind} ${index + 1}`;
}

/** The checks that a group and a trace share. */
const identityChecks = (item: Record<string, unknown>, usedIds: Set<unknown>) => [
  () => assertName(item.name),
  () => assertThat(typeof item.id === "string" && UUID.test(item.id), "The id is not valid."),
  () => {
    assertThat(!usedIds.has(item.id), "Its id is in the file twice.");
    usedIds.add(item.id);
  },
  () => assertDate(item.createdAt, "createdAt"),
];

function assertBackupSection(section: unknown, number: number) {
  assertThat(isRecord(section), `Section ${number} must be an object.`);
  assertThat(isPoint(section.anchor), `Section ${number} has no valid anchor.`);
  assertThat(isAmount(section.areaAcres), `Section ${number} has no valid area.`);
  assertThat(isAmount(section.perimeterM), `Section ${number} has no valid perimeter.`);
  assertName(section.name);
  if (section.color !== null) assertColor(section.color);
}

const traceChecks = (trace: Record<string, unknown>, usedIds: Set<unknown>, groupIds: Set<unknown>) => [
  ...identityChecks(trace, usedIds),
  () => assertDate(trace.updatedAt, "updatedAt"),
  () => assertColor(trace.color),
  () => assertThat(trace.groupId === null || groupIds.has(trace.groupId), "Its group is not in the file."),
  () => assertPaths(trace.paths),
  () => assertDividers(trace.dividers),
  () => assertThat(isAmount(trace.distanceM), '"distanceM" must be a number from 0.'),
  () => assertThat(isAmountOrNull(trace.areaAcres), '"areaAcres" must be a number from 0, or null.'),
  () => {
    assertThat(Array.isArray(trace.sections), "It has no list of sections.");
    trace.sections.forEach((section, i) => {
      assertBackupSection(section, i + 1);
    });
  },
];

function checkItems(
  kind: string,
  items: unknown[],
  toChecks: (item: Record<string, unknown>) => (() => void)[],
): { valid: unknown[]; problems: string[] } {
  const valid: unknown[] = [];
  const problems = items.flatMap((item, i) => {
    const label = labelOf(kind, item, i);
    if (!isRecord(item)) return [`${label}: It must be an object.`];
    const found = collectProblems(label, toChecks(item));
    if (found.length === 0) valid.push(item);
    return found;
  });
  return { valid, problems };
}

/** Gives a trace of a version 1 file the section colors of version 2. Bad data stays as it is for the checks. */
function addSectionColors(trace: unknown): unknown {
  if (!isRecord(trace) || !Array.isArray(trace.sections)) return trace;
  const sections = trace.sections.map((s: unknown) => (isRecord(s) ? { ...s, color: null } : s));
  return { ...trace, sections };
}

function parseFile(text: string): Record<string, unknown> & { traces: unknown[]; groups: unknown[] } {
  const fail = (problem: string): never => {
    throw new InvalidBackupError([problem]);
  };
  const byteCount = countBytes(text);
  // Before JSON.parse, because a very large file can stop the browser.
  assertBackupSize(byteCount);
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return fail("The file is not a map-trace backup, or it is not complete.");
  }
  if (!isRecord(file) || file.format !== BACKUP_FORMAT) return fail("The file is not a map-trace backup.");
  const isOldVersion = file.formatVersion === VERSION_WITHOUT_SECTION_COLORS;
  if (!isOldVersion && file.formatVersion !== BACKUP_FORMAT_VERSION) {
    return fail(
      `The file has a different format version. This app reads only versions ${VERSION_WITHOUT_SECTION_COLORS} and ${BACKUP_FORMAT_VERSION}.`,
    );
  }
  const { traces, groups } = file;
  if (!Array.isArray(traces) || !Array.isArray(groups))
    return fail("The file has no list of traces or groups.");
  const limitProblem = findLimitProblem({ traces, groups }, byteCount);
  if (limitProblem) fail(limitProblem);
  return { ...file, traces: isOldVersion ? traces.map(addSectionColors) : traces, groups };
}

/** The valid traces and groups of a backup, and the problems of all others. */
export function inspectBackup(text: string): { backup: Backup; problems: string[] } {
  const file = parseFile(text);
  const usedGroupIds = new Set<unknown>();
  const usedTraceIds = new Set<unknown>();
  const groups = checkItems("Group", file.groups, (group) => identityChecks(group, usedGroupIds));
  const traces = checkItems("Trace", file.traces, (trace) => traceChecks(trace, usedTraceIds, usedGroupIds));
  const fileProblems = collectProblems("File", [() => assertDate(file.exportedAt, "exportedAt")]);
  return {
    backup: {
      exportedAt: file.exportedAt as string,
      groups: groups.valid as TraceGroup[],
      traces: traces.valid as BackupTrace[],
    },
    problems: [...fileProblems, ...groups.problems, ...traces.problems],
  };
}

/**
 * Checks the shape of a backup. Throws InvalidBackupError with all problems. The geometry rules, such as no crossing
 * lines, are not checked here.
 */
export function parseBackup(text: string): Backup {
  const { backup, problems } = inspectBackup(text);
  if (problems.length > 0) throw new InvalidBackupError(problems);
  return backup;
}

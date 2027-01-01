import { type BackupTrace, InvalidBackupError, inspectBackup, traceLabel } from "./backup.ts";
import { InvalidTraceError } from "./input.ts";
import { buildTraceUpdate, type TraceContent } from "./save.ts";
import { toStoredTraceContent } from "./stored.ts";
import type { TraceGroup } from "./types.ts";

// The same limit as in firestore.rules.
const MAX_GEOMETRY_LENGTH = 900_000;
// A document has at most 1 MiB. The rest is for the owner, the dates, and the other small fields.
const MAX_CONTENT_BYTES = 1_040_000;
// The rules count UTF-16 units in the emulator, so an emoji counts as two. The other checks count it as one.
const MAX_NAME_UNITS = 200;
// The clocks of two computers are never equal. The rules make the final decision about a date in the future.
const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

export interface ImportedTrace {
  /** The id in the file. */
  id: string;
  groupId: string | null;
  createdAt: string;
  updatedAt: string;
  content: TraceContent;
}

/** A backup that passed all checks, with new calculated lengths and areas. */
export interface TraceImport {
  exportedAt: string;
  groups: TraceGroup[];
  /** In the custom order, top first. */
  traces: ImportedTrace[];
}

interface ImportOptions {
  /** The current time in milliseconds. */
  now: number;
  createId?: () => string;
}

function buildImportedTrace(trace: BackupTrace, createId: () => string): ImportedTrace {
  const { id, groupId, name, color, paths, dividers, createdAt, updatedAt } = trace;
  // Sections that are "saved" keep the order of the file. The calculation puts new ones in the order of the faces.
  const sections = trace.sections.map(({ name, color, anchor }) => ({
    id: createId(),
    name,
    color: color?.toLowerCase() ?? null,
    anchor,
  }));
  const content = buildTraceUpdate(
    { name, color, paths, dividers },
    { saved: { color, sections }, createId },
  );
  const isSameList =
    content.sections.length === sections.length && content.sections.every((s, i) => s.id === sections[i]?.id);
  if (!isSameList) throw new InvalidTraceError("The sections do not match the dividers.");

  const stored = toStoredTraceContent(content);
  const byteCount = new TextEncoder().encode(JSON.stringify(stored)).length;
  if (stored.geometry.length > MAX_GEOMETRY_LENGTH || byteCount > MAX_CONTENT_BYTES) {
    throw new InvalidTraceError("It has too many points for one trace.");
  }
  return { id, groupId, createdAt, updatedAt, content };
}

function findNameProblem(name: string): string | null {
  return name.length > MAX_NAME_UNITS ? "Its name is too long. An emoji counts as two characters." : null;
}

function findDateProblem(
  { createdAt, updatedAt }: { createdAt: string; updatedAt?: string },
  now: number,
): string | null {
  if (Date.parse(updatedAt ?? createdAt) > now + CLOCK_TOLERANCE_MS) return "It has a date in the future.";
  if (updatedAt !== undefined && Date.parse(createdAt) > Date.parse(updatedAt)) {
    return "It was changed before it was created.";
  }
  return null;
}

/** Checks all of a backup and calculates its traces again. Throws InvalidBackupError with all problems. */
export function readTraceImport(
  text: string,
  { now, createId = () => crypto.randomUUID() }: ImportOptions,
): TraceImport {
  const { backup, problems } = inspectBackup(text);
  for (const group of backup.groups) {
    for (const problem of [findNameProblem(group.name), findDateProblem(group, now)]) {
      if (problem) problems.push(`Group "${group.name}": ${problem}`);
    }
  }
  const traces = backup.traces.flatMap((trace) => {
    const label = traceLabel(trace.name);
    for (const problem of [findNameProblem(trace.name), findDateProblem(trace, now)]) {
      if (problem) problems.push(`${label}: ${problem}`);
    }
    try {
      return [buildImportedTrace(trace, createId)];
    } catch (err) {
      if (!(err instanceof InvalidTraceError)) throw err;
      problems.push(`${label}: ${err.message}`);
      return [];
    }
  });
  if (problems.length > 0) throw new InvalidBackupError(problems);
  return { exportedAt: backup.exportedAt, groups: backup.groups, traces };
}

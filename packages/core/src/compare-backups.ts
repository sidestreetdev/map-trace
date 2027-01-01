import type { Backup, BackupSection, BackupTrace } from "./backup.ts";

// Files of the first version of the app have numbers from PostGIS. The browser calculates them in a different way, so
// the last digits can differ.
const RELATIVE_TOLERANCE = 1e-6;

const isEqual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function isClose(a: number | null, b: number | null): boolean {
  if (a === null || b === null) return a === b;
  return Math.abs(a - b) <= RELATIVE_TOLERANCE * Math.max(a, b);
}

/** Pairs the items with the same id first, then the others with the same creation date. An import can change an id. */
function pairItems<T extends { id: string; createdAt: string }>(oldItems: T[], newItems: T[]) {
  const unpaired = new Set(newItems);
  const pairOf = new Map<T, T>();
  for (const isSame of [(a: T, b: T) => a.id === b.id, (a: T, b: T) => a.createdAt === b.createdAt]) {
    for (const oldItem of oldItems) {
      if (pairOf.has(oldItem)) continue;
      const match = [...unpaired].find((newItem) => isSame(oldItem, newItem));
      if (!match) continue;
      pairOf.set(oldItem, match);
      unpaired.delete(match);
    }
  }
  return { pairOf, missing: oldItems.filter((item) => !pairOf.has(item)), added: [...unpaired] };
}

function compareSections(oldSections: BackupSection[], newSections: BackupSection[]): string[] {
  const names = (sections: BackupSection[]) => sections.map((s) => s.name).join(", ") || "none";
  if (names(oldSections) !== names(newSections) || oldSections.length !== newSections.length) {
    return [`sections: ${names(oldSections)} -> ${names(newSections)}`];
  }
  return oldSections.flatMap((before, i) => {
    const after = newSections[i] as BackupSection;
    const label = `section "${before.name}"`;
    const colorOf = (section: BackupSection) => section.color ?? "the color of the trace";
    return [
      ...(before.color === after.color ? [] : [`${label} color: ${colorOf(before)} -> ${colorOf(after)}`]),
      ...(isEqual(before.anchor, after.anchor)
        ? []
        : [`${label} anchor: ${before.anchor.join(", ")} -> ${after.anchor.join(", ")}`]),
      ...(isClose(before.areaAcres, after.areaAcres)
        ? []
        : [`${label} area in acres: ${before.areaAcres} -> ${after.areaAcres}`]),
      ...(isClose(before.perimeterM, after.perimeterM)
        ? []
        : [`${label} perimeter in meters: ${before.perimeterM} -> ${after.perimeterM}`]),
    ];
  });
}

function compareTraces(before: BackupTrace, after: BackupTrace): string[] {
  const texts = (["name", "color", "createdAt", "updatedAt"] as const).flatMap((field) =>
    before[field] === after[field] ? [] : [`${field}: ${before[field]} -> ${after[field]}`],
  );
  const points = (["paths", "dividers"] as const).flatMap((field) =>
    isEqual(before[field], after[field]) ? [] : [`${field}: the points are different`],
  );
  return [
    ...texts,
    ...points,
    ...(isClose(before.distanceM, after.distanceM)
      ? []
      : [`length in meters: ${before.distanceM} -> ${after.distanceM}`]),
    ...(isClose(before.areaAcres, after.areaAcres)
      ? []
      : [`area in acres: ${before.areaAcres ?? "none"} -> ${after.areaAcres ?? "none"}`]),
    ...compareSections(before.sections, after.sections),
  ];
}

/** One line for each difference between two backups. Empty if they hold the same traces and groups. */
export function compareBackups(before: Backup, after: Backup): string[] {
  const groups = pairItems(before.groups, after.groups);
  const traces = pairItems(before.traces, after.traces);
  const groupLines = [...groups.pairOf].flatMap(([a, b]) => [
    ...(a.name === b.name ? [] : [`Group "${a.name}": name: ${a.name} -> ${b.name}`]),
    ...(a.createdAt === b.createdAt
      ? []
      : [`Group "${a.name}": createdAt: ${a.createdAt} -> ${b.createdAt}`]),
  ]);

  const newGroupIdOf = new Map([...groups.pairOf].map(([a, b]) => [a.id, b.id]));
  const groupName = (backup: Backup, id: string | null) =>
    backup.groups.find((g) => g.id === id)?.name ?? "none";
  const traceLines = [...traces.pairOf].flatMap(([a, b]) => {
    const expectedGroupId = a.groupId === null ? null : newGroupIdOf.get(a.groupId);
    const lines = compareTraces(a, b);
    if (expectedGroupId !== b.groupId) {
      lines.push(`group: ${groupName(before, a.groupId)} -> ${groupName(after, b.groupId)}`);
    }
    return lines.map((line) => `Trace "${a.name}": ${line}`);
  });

  // Only the pairs, so one missing trace does not also change the place of all traces below it.
  const newOrder = after.traces.filter((t) => [...traces.pairOf.values()].includes(t));
  const orderLines = before.traces
    .filter((t) => traces.pairOf.has(t))
    .flatMap((t, i) => {
      const place = newOrder.indexOf(traces.pairOf.get(t) as BackupTrace);
      return place === i ? [] : [`Trace "${t.name}": place in the custom order: ${i + 1} -> ${place + 1}`];
    });

  return [
    ...groups.missing.map((g) => `Group "${g.name}": only in the old file`),
    ...groups.added.map((g) => `Group "${g.name}": only in the new file`),
    ...groupLines,
    ...traces.missing.map((t) => `Trace "${t.name}": only in the old file`),
    ...traces.added.map((t) => `Trace "${t.name}": only in the new file`),
    ...traceLines,
    ...orderLines,
  ];
}

export const SortMode = {
  Name: "name",
  Created: "created",
  Modified: "modified",
  Custom: "custom",
} as const;
export type SortMode = (typeof SortMode)[keyof typeof SortMode];

export const SortDirection = { Asc: "asc", Desc: "desc" } as const;
export type SortDirection = (typeof SortDirection)[keyof typeof SortDirection];

export interface SortSetting {
  mode: SortMode;
  direction: SortDirection;
}

export interface SortableTrace {
  id: string;
  name: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

// The list showed the newest edit first before sorting existed, so the default keeps that order.
export const DEFAULT_SORT: SortSetting = { mode: SortMode.Modified, direction: SortDirection.Desc };

const MODES: readonly string[] = Object.values(SortMode);
const DIRECTIONS: readonly string[] = Object.values(SortDirection);

export function sortHasDirection(mode: SortMode): boolean {
  return mode !== SortMode.Custom;
}

function compareByMode(a: SortableTrace, b: SortableTrace, mode: SortMode): number {
  switch (mode) {
    case SortMode.Name:
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    case SortMode.Created:
      return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    case SortMode.Modified:
      return Date.parse(a.updatedAt) - Date.parse(b.updatedAt);
    case SortMode.Custom:
      return a.position - b.position;
  }
}

/** Returns a new array. A tie breaks on id, so equal keys keep one fixed order. */
export function sortTraces<T extends SortableTrace>(traces: readonly T[], setting: SortSetting): T[] {
  const sign = sortHasDirection(setting.mode) && setting.direction === SortDirection.Desc ? -1 : 1;
  return [...traces].sort(
    (a, b) => sign * compareByMode(a, b, setting.mode) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** Returns the ids with the item at fromIndex moved to toIndex. */
export function moveId(ids: readonly string[], fromIndex: number, toIndex: number): string[] {
  const next = [...ids];
  const [moved] = next.splice(fromIndex, 1);
  if (moved === undefined) return next;
  next.splice(Math.max(0, Math.min(toIndex, next.length)), 0, moved);
  return next;
}

/** Reads a stored setting. Bad or missing parts fall back to the default. */
export function parseSortSetting(raw: string | null): SortSetting {
  try {
    const value: unknown = JSON.parse(raw ?? "null");
    if (typeof value !== "object" || value === null) return DEFAULT_SORT;
    const { mode, direction } = value as Record<string, unknown>;
    return {
      mode: typeof mode === "string" && MODES.includes(mode) ? (mode as SortMode) : DEFAULT_SORT.mode,
      direction:
        typeof direction === "string" && DIRECTIONS.includes(direction)
          ? (direction as SortDirection)
          : DEFAULT_SORT.direction,
    };
  } catch {
    return DEFAULT_SORT;
  }
}

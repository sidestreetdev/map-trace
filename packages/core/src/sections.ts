import {
  computeFaces,
  isStrictlyInsideRing,
  type LngLat,
  M2_PER_ACRE,
  nextSectionName,
  type Path,
  pathDistanceM,
  pickFaceOwners,
  pointInside,
  ringAreaM2,
} from "@map-trace/geo";
import { InvalidTraceError } from "./input.ts";
import type { Section, SectionInput } from "./types.ts";

/** A section that is already saved, without its measurements. */
export type SavedSection = Pick<Section, "id" | "name" | "color" | "anchor">;

interface Candidate {
  /** Null for a section that is not saved yet. */
  id: string | null;
  name: string;
  color: string | null;
  anchor: LngLat;
}

export interface SectionsOptions {
  ring: Path;
  /** Must pass findDividerProblem. */
  dividers: Path[];
  /** The sections of the trace before this save, in creation order. */
  saved: SavedSection[];
  /** The section list of the save. When it is undefined, the saved sections stay the candidates. */
  requested: SectionInput[] | undefined;
  createId: () => string;
}

/** For each face, the index of the first anchor in it, or null. */
export function findFaceOwners(faces: Path[], anchors: LngLat[]): (number | null)[] {
  const faceOfAnchor = anchors.map((anchor) => {
    const face = faces.findIndex((f) => isStrictlyInsideRing(f, anchor));
    return face === -1 ? null : face;
  });
  return pickFaceOwners(faceOfAnchor, faces.length);
}

function listCandidates(saved: SavedSection[], requested: SectionInput[] | undefined): Candidate[] {
  if (!requested) return saved;
  const requestedById = new Map<string, SectionInput>();
  for (const section of requested) {
    if (section.id === undefined) continue;
    if (requestedById.has(section.id)) throw new InvalidTraceError("A section id is in the list twice.");
    requestedById.set(section.id, section);
  }
  const savedIds = new Set(saved.map((s) => s.id));
  if ([...requestedById.keys()].some((id) => !savedIds.has(id))) {
    throw new InvalidTraceError("A section id does not belong to this trace.");
  }
  // Saved sections keep their creation order, so the older one still wins a shared face.
  const kept = saved.flatMap(({ id, color }) => {
    const section = requestedById.get(id);
    return section ? [{ id, name: section.name, color, anchor: section.anchor }] : [];
  });
  const added = requested
    .filter((s) => s.id === undefined)
    .map((s) => ({ id: null, name: s.name, color: null, anchor: s.anchor }));
  return [...kept, ...added];
}

/**
 * The sections of a trace, one for each face of its ring and dividers, in creation order. Each face goes to the oldest
 * candidate whose anchor is in it. A face with no candidate gets a new "Section N". A candidate with no face is left
 * out.
 */
export function computeSections({ ring, dividers, saved, requested, createId }: SectionsOptions): Section[] {
  // The API also skips the id checks when there are no dividers.
  if (dividers.length === 0) return [];

  const candidates = listCandidates(saved, requested);
  const faces = computeFaces(ring, dividers);
  const owners = findFaceOwners(
    faces,
    candidates.map((c) => c.anchor),
  );
  const namesInUse = owners.flatMap((o) => (o === null ? [] : [(candidates[o] as Candidate).name]));

  const kept: { owner: number; section: Section }[] = [];
  const added: Section[] = [];
  faces.forEach((face, i) => {
    const owner = owners[i] ?? null;
    const candidate = owner === null ? null : (candidates[owner] as Candidate);
    const name = candidate?.name ?? nextSectionName(namesInUse);
    if (!candidate) namesInUse.push(name);
    const section: Section = {
      id: candidate?.id ?? createId(),
      name,
      color: candidate?.color ?? null,
      anchor: candidate?.anchor ?? pointInside(face),
      areaAcres: ringAreaM2(face) / M2_PER_ACRE,
      perimeterM: pathDistanceM(face),
      ring: face,
    };
    if (owner !== null && candidate?.id) kept.push({ owner, section });
    else added.push(section);
  });
  // Candidates list the saved sections in creation order, so the owner index gives that order back.
  kept.sort((a, b) => a.owner - b.owner);
  return [...kept.map((k) => k.section), ...added];
}

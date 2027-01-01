import {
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

/** A section in the editor. `id` is null until the first save. `key` stays the same across saves and renders. */
export interface SectionDraft {
  key: string;
  id: string | null;
  name: string;
  /** Null when the section uses the color of its trace. */
  color: string | null;
  anchor: LngLat;
}

export interface LiveSection {
  section: SectionDraft;
  face: Path;
  areaAcres: number;
  perimeterM: number;
}

export interface SectionLayout {
  /** Every section to keep in the editor, oldest first, with anchors moved inside their faces. */
  sections: SectionDraft[];
  /** The sections that have a face now, in the order of `sections`. */
  live: LiveSection[];
  /** Saved sections with no face now. A save deletes them. */
  removed: SectionDraft[];
}

// An anchor closer to an edge of its face than this share of the face size moves to the middle of the face.
const ANCHOR_EDGE_MARGIN = 0.15;

function distanceToSegment(p: LngLat, a: LngLat, b: LngLat): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSquared));
  return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
}

/** Planar lng/lat test, like the divider rules. Good enough to keep a label off an edge. */
function isNearEdge(face: Path, p: LngLat): boolean {
  const lngs = face.map((q) => q[0]);
  const lats = face.map((q) => q[1]);
  const size = Math.min(Math.max(...lngs) - Math.min(...lngs), Math.max(...lats) - Math.min(...lats));
  let nearest = Number.POSITIVE_INFINITY;
  for (let i = 0; i < face.length - 1; i++) {
    nearest = Math.min(nearest, distanceToSegment(p, face[i] as LngLat, face[i + 1] as LngLat));
  }
  return nearest < size * ANCHOR_EDGE_MARGIN;
}

/**
 * Gives each face to the oldest section whose anchor is in it, the same rule the API uses. Nothing is deleted here:
 * a section that loses its face keeps its anchor, so it comes back if a later edit gives it a face again. Only new
 * sections that were never saved go away with their face.
 *
 * An owner's anchor that comes close to an edge moves to a point inside its face. Thus the anchor moves out of the
 * way of a divider that the user drags toward it, and the section keeps its name. An anchor away from the edges stays
 * where it is, so it lands on the same side again when a removed divider comes back.
 */
export function layoutSections(faces: Path[], sections: SectionDraft[], newKey: () => string): SectionLayout {
  const faceOfAnchor = sections.map((s) => {
    const face = faces.findIndex((f) => isStrictlyInsideRing(f, s.anchor));
    return face === -1 ? null : face;
  });
  const owners = pickFaceOwners(faceOfAnchor, faces.length);
  const ownedFace = new Map<number, Path>();
  owners.forEach((owner, face) => {
    if (owner !== null) ownedFace.set(owner, faces[face] as Path);
  });

  const kept: SectionDraft[] = [];
  const faceOf = new Map<SectionDraft, Path>();
  sections.forEach((s, i) => {
    const face = ownedFace.get(i);
    if (!face && s.id === null) return;
    const next = face && isNearEdge(face, s.anchor) ? { ...s, anchor: pointInside(face) } : s;
    kept.push(next);
    if (face) faceOf.set(next, face);
  });
  const names = kept.map((s) => s.name);
  owners.forEach((owner, face) => {
    if (owner !== null) return;
    const ring = faces[face] as Path;
    const name = nextSectionName(names);
    names.push(name);
    const s: SectionDraft = { key: newKey(), id: null, name, color: null, anchor: pointInside(ring) };
    kept.push(s);
    faceOf.set(s, ring);
  });

  const live = kept.flatMap((section) => {
    const face = faceOf.get(section);
    return face
      ? [{ section, face, areaAcres: ringAreaM2(face) / M2_PER_ACRE, perimeterM: pathDistanceM(face) }]
      : [];
  });
  return { sections: kept, live, removed: kept.filter((s) => !faceOf.has(s)) };
}

import {
  computeFaces,
  DIVIDER_PROBLEM_MESSAGES,
  findDividerProblem,
  formatAcres,
  formatDistance,
  type LngLat,
  measure,
  type Path,
  samePoint,
  traceDistanceM,
} from "@map-trace/geo";
import { ACCESS_HASH, createAccessView } from "./access-screen.ts";
import type {
  DamagedTrace,
  SavedTrace,
  Section,
  SectionSummary,
  Trace,
  TraceGroup,
  TraceSummary,
} from "./api.ts";
import { createBackupPanel } from "./backup-panel.ts";
import {
  acceptsNewPoints,
  addPoint,
  attachAt,
  canAddDivider,
  canCloseAt,
  closeRing,
  type Draft,
  deleteDivider,
  deleteDividerPoint,
  deletePoint,
  emptyDraft,
  extendDivider,
  findSnap,
  finishActive,
  finishDivider,
  finishedDividers,
  finishPath,
  insertDividerPoint,
  insertPoint,
  isOnSnapTarget,
  LineKind,
  moveDividerPoint,
  movePoint,
  pathIsClosed,
  pointAt,
  ringOf,
  savablePaths,
  startDivider,
  type VertexRef,
} from "./editor.ts";
import {
  type FillState,
  LabelSet,
  type MapLabel,
  type SegmentInfo,
  type ShownSection,
  type ShownTrace,
  TraceMap,
  UNSAVED_COLOR,
  type VertexInfo,
} from "./map.ts";
import { type LiveSection, layoutSections, type SectionDraft } from "./sections.ts";
import { groupCheckState, selectionButtons } from "./selection.ts";
import { openSession } from "./session.ts";
import { showAccountBar } from "./session-screens.ts";
import {
  parseSortSetting,
  placeId,
  SortDirection,
  SortMode,
  type SortSetting,
  sortHasDirection,
  sortTraces,
} from "./sort.ts";
import { NoAccessError, TraceConflictError } from "./store-errors.ts";
import "./side-street.css";
import "./style.css";

// A second click this close to the last point ends the path (this is how double-click works).
const FINISH_TOLERANCE_PX = 8;
// A divider end this close to the ring or another divider snaps onto it.
const SNAP_TOLERANCE_PX = 12;
// The totals line shows the summed distance only when it differs from the covered distance by more than 1 ft.
const SUMMED_DISTANCE_MIN_DIFF_M = 0.3048;

interface EditState {
  /** The trace as the user opened it or saved it last. Null for a new trace. */
  saved: Pick<SavedTrace, "id" | "version"> | null;
  name: string;
  draft: Draft;
  history: Draft[];
  selected: VertexRef | null;
  /** The next map click starts a divider. */
  addingDivider: boolean;
  sections: SectionDraft[];
  live: LiveSection[];
  /** Saved sections that the next save deletes, because they have no face now. */
  removed: SectionDraft[];
  confirmRemove: boolean;
  dirty: boolean;
  dragging: boolean;
  /** What to do after the user agrees to discard the unsaved changes. */
  confirmLeave: (() => void) | null;
  confirmDelete: boolean;
  /** Why the last save found a conflict. The changes stay until the user discards them. */
  conflict: string | null;
  saving: boolean;
  error: string | null;
  notice: string | null;
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const panel = $<HTMLElement>("#panel-content");

// With login, nothing below runs before the user logs in with an account that has access.
const { api, account, accessAdmin, storageKey } = await openSession();
if (account) {
  const signOut = () => account.signOut().catch((err) => toast(failureMessage("Could not sign out", err)));
  showAccountBar({ email: account.email, onSignOut: () => leaveEditor(signOut) });
}
const accessView =
  accessAdmin &&
  createAccessView({ admin: accessAdmin, onOpen: () => go(ACCESS_HASH), onClose: () => go("#/") });

const backupPanel = createBackupPanel({
  api,
  email: account?.email,
  onImported: () => {
    // The user can open a different screen during the import. The list loads again when they return to it.
    if (backupPanel.isConnected) showList();
  },
});

let edit: EditState | null = null;

const traceMap = new TraceMap($<HTMLElement>("#map"), {
  onMapClick(p, px) {
    if (!edit) return;
    const d = edit.draft;
    if (edit.addingDivider || d.activeDivider !== null) return addDividerPointAt(p, px);
    const path = d.active === null ? undefined : d.paths[d.active];
    const last = path?.[path.length - 1];
    if (last && traceMap.pixelDistance(last, px) < FINISH_TOLERANCE_PX) {
      change(finishPath(d));
      return;
    }
    if (!acceptsNewPoints(d)) {
      flash("This trace is a closed ring. Drag, add, or delete its points to change it, or add a divider.");
      return;
    }
    change(addPoint(d, p));
  },
  onVertexClick(ref) {
    if (!edit) return;
    const d = edit.draft;
    if (edit.addingDivider || d.activeDivider !== null) return onVertexClickWhileDividing(ref);
    if (ref.line === LineKind.Path) {
      if (canCloseAt(d, ref.path, ref.index)) return change(closeRing(d));
      const path = d.paths[ref.path] ?? [];
      if (d.active === ref.path && ref.index === path.length - 1) return change(finishPath(d));
    }
    edit.selected = ref;
    render();
  },
  onVertexDelete(ref) {
    if (edit) change(deleteVertex(edit.draft, ref));
  },
  onVertexDragStart() {
    if (!edit) return;
    edit.history.push(edit.draft);
    edit.dragging = true;
  },
  onVertexDrag(ref, p) {
    if (!edit) return;
    edit.draft =
      ref.line === LineKind.Path
        ? movePoint(edit.draft, ref.path, ref.index, p)
        : moveDividerPoint(edit.draft, ref.path, ref.index, p);
    edit.dirty = true;
    render();
  },
  onVertexDragEnd(ref) {
    if (!edit) return;
    edit.dragging = false;
    edit.draft = snapDividerEnd(edit.draft, ref);
    render();
  },
  onMidpointClick(line, pi, si, p) {
    if (!edit) return;
    change(
      line === LineKind.Path ? insertPoint(edit.draft, pi, si, p) : insertDividerPoint(edit.draft, pi, si, p),
    );
  },
});
traceMap.map.on("zoomend", () => edit && !edit.dragging && render());
// Playwright reads the drawn features through this handle, because the map draws to a canvas.
(window as unknown as { __mapTrace: unknown }).__mapTrace = traceMap.map;

function deleteVertex(d: Draft, ref: VertexRef): Draft {
  return ref.line === LineKind.Path
    ? deletePoint(d, ref.path, ref.index)
    : deleteDividerPoint(d, ref.path, ref.index);
}

/** A click while the user draws a divider: the first click starts it on a line, a click on a line ends it. */
function addDividerPointAt(p: LngLat, px: { x: number; y: number }) {
  if (!edit) return;
  const d = edit.draft;
  const divider = d.activeDivider === null ? undefined : d.dividers[d.activeDivider];
  const last = divider?.[divider.length - 1];
  if (last && traceMap.pixelDistance(last, px) < FINISH_TOLERANCE_PX) return change(finishDivider(d));
  const snap = findSnap(d, px, traceMap.toScreen, SNAP_TOLERANCE_PX, d.activeDivider);
  if (d.activeDivider === null) {
    if (!snap) return flash("Start the divider on the boundary or on another divider.");
    edit.addingDivider = false;
    return change(startDivider(attachAt(d, snap), snap.point));
  }
  if (!snap) return change(extendDivider(d, p));
  change(finishDivider(extendDivider(attachAt(d, snap), snap.point)));
}

/** A click on an existing point while the user draws a divider uses that exact point. */
function onVertexClickWhileDividing(ref: VertexRef) {
  if (!edit) return;
  const d = edit.draft;
  const p = pointAt(d, ref);
  if (!p) return;
  if (ref.line === LineKind.Divider && ref.path === d.activeDivider) {
    const divider = d.dividers[ref.path] as Path;
    if (ref.index === divider.length - 1) change(finishDivider(d));
    return;
  }
  if (d.activeDivider === null) {
    edit.addingDivider = false;
    return change(startDivider(d, p));
  }
  change(finishDivider(extendDivider(d, p)));
}

/** A dragged divider end that lands near the ring or another divider joins it at an exact shared point. */
function snapDividerEnd(d: Draft, ref: VertexRef): Draft {
  if (ref.line !== LineKind.Divider) return d;
  const divider = d.dividers[ref.path];
  const p = pointAt(d, ref);
  if (!divider || !p || (ref.index !== 0 && ref.index !== divider.length - 1)) return d;
  if (isOnSnapTarget(d, p, ref.path)) return d;
  const snap = findSnap(d, traceMap.toScreen(p), traceMap.toScreen, SNAP_TOLERANCE_PX, ref.path);
  return snap ? moveDividerPoint(attachAt(d, snap), ref.path, ref.index, snap.point) : d;
}

function change(next: Draft) {
  if (!edit || next === edit.draft) return;
  edit.history.push(edit.draft);
  edit.draft = next;
  edit.selected = null;
  edit.dirty = true;
  edit.error = null;
  edit.notice = null;
  render();
}

function undo() {
  if (!edit) return;
  const prev = edit.history.pop();
  if (!prev) return;
  edit.draft = prev;
  edit.selected = null;
  edit.dirty = true;
  render();
}

let flashTimer: number | undefined;
function flash(message: string) {
  if (!edit) return;
  edit.notice = message;
  render();
  clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => {
    if (edit?.notice === message) {
      edit.notice = null;
      render();
    }
  }, 3000);
}

// The panel notice only exists while editing; the locate button also works in the list view.
const toastEl = $<HTMLElement>("#toast");
let toastTimer: number | undefined;
function toast(message: string) {
  toastEl.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.textContent = "";
  }, 4000);
}

traceMap.locate.on("error", (e: unknown) => {
  const code = (e as GeolocationPositionError).code;
  toast(
    code === 1
      ? "Location is blocked. Allow it in the browser settings."
      : "Could not get your location. Try again.",
  );
});
// MapLibre checks the Permissions API first, so it leaves the button on in a browser that has
// that API but no geolocation. It also fires no error event, so set the state and message here.
if (!("geolocation" in navigator)) {
  toast("This browser has no location support. Move the map to find your place.");
  traceMap.ready.then(() => {
    const button = document.querySelector<HTMLButtonElement>("button.maplibregl-ctrl-geolocate");
    if (!button) return;
    button.disabled = true;
    button.title = "Location not available";
    button.setAttribute("aria-label", button.title);
  });
}

// ---------- Selection ----------
// Selection lives outside the list view, so it survives a trip to the editor and back. It is also kept in
// localStorage, like the overlay toggle, so it survives a reload. It holds trace ids and section ids. A section is
// selected on its own: selecting a trace does not select its sections.

const SELECTION_KEY = storageKey("selection");
const selected = new Set<string>(loadIds(SELECTION_KEY));
let summaries: TraceSummary[] = [];
// The list has no points, so the paths of selected traces come from GET /api/traces/:id. The colors do not come from
// here but from the list, so a new color shows at once.
const pathCache = new Map<string, Pick<Trace, "updatedAt" | "paths" | "dividers" | "sections">>();

function loadIds(key: string): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function saveIds(key: string, ids: Set<string>) {
  try {
    localStorage.setItem(key, JSON.stringify([...ids]));
  } catch {
    // Storage can be blocked.
  }
}

function saveSelection() {
  saveIds(SELECTION_KEY, selected);
}

function setSummaries(traces: TraceSummary[]) {
  summaries = traces;
  const ids = new Set(traces.flatMap((t) => [t.id, ...t.sections.map((s) => s.id)]));
  for (const id of selected) if (!ids.has(id)) selected.delete(id);
  saveSelection();
}

async function loadSelectedPaths() {
  const missing = summaries.filter((t) => isShown(t) && pathCache.get(t.id)?.updatedAt !== t.updatedAt);
  await Promise.all(
    missing.map(async (t) => {
      const full = await api.get(t.id);
      pathCache.set(t.id, full);
    }),
  );
}

/** True if the trace or one of its sections is selected. */
function isShown(t: TraceSummary) {
  return selected.has(t.id) || t.sections.some((s) => selected.has(s.id));
}

interface ShownItems {
  traces: ShownTrace[];
  sections: ShownSection[];
  labels: MapLabel[];
}

/** A color that the user tries in the picker of a trace or a section, before the save. */
interface ColorPreview {
  id: string;
  color: string;
}

// Section names show when the trace or the section is selected.
function shownItems(preview?: ColorPreview): ShownItems {
  const colorOf = <C>(item: { id: string; color: C }) =>
    item.id === preview?.id ? preview.color : item.color;
  const items: ShownItems = { traces: [], sections: [], labels: [] };
  for (const t of summaries) {
    const full = pathCache.get(t.id);
    // The editor draws the trace it has open.
    if (!isShown(t) || !full || t.id === edit?.saved?.id) continue;
    const color = colorOf(t);
    const ownColors = new Map(t.sections.map((s) => [s.id, colorOf(s)]));
    const sections = full.sections.map((s) => ({ ...s, ownColor: ownColors.get(s.id) ?? null }));
    const traceSelected = selected.has(t.id);
    if (traceSelected) {
      items.traces.push({
        id: t.id,
        color,
        isClosed: t.isClosed,
        paths: full.paths,
        dividers: full.dividers,
        sections,
      });
    }
    for (const s of sections) {
      const sectionSelected = selected.has(s.id);
      if (sectionSelected)
        items.sections.push({ id: s.id, traceColor: color, ownColor: s.ownColor, ring: s.ring });
      if (traceSelected || sectionSelected) items.labels.push({ text: s.name, at: s.anchor });
    }
  }
  return items;
}

function drawSelection(items: ShownItems = shownItems()) {
  traceMap.drawSelection(items.traces, items.sections);
  traceMap.setLabels(LabelSet.Selection, items.labels);
}

function fitSelection() {
  const items = shownItems();
  traceMap.fitTo([...items.traces.flatMap((t) => t.paths), ...items.sections.map((s) => s.ring)]);
}

async function showSelection(fit: boolean) {
  drawSelection();
  try {
    // Opening the editor straight from a link skips the list, so nothing knows the selected traces yet.
    if (summaries.length === 0 && selected.size > 0) setSummaries(await api.list());
    await loadSelectedPaths();
  } catch (err) {
    listError(failureMessage("Could not load a selected trace", err));
  }
  drawSelection();
  if (fit) fitSelection();
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// ---------- Routing ----------
// #/            list of traces
// #/new         new trace
// #/trace/<id>  edit a saved trace
// #/access      access list, only for an admin

async function route() {
  const hash = location.hash || "#/";
  const m = hash.match(/^#\/trace\/([0-9a-f-]+)$/);
  if (hash === "#/new") {
    startEdit(null);
    showSelection(false);
  } else if (m?.[1]) {
    const id = m[1];
    if (edit?.saved?.id === id) return;
    panel.innerHTML = `<p class="muted">Loading trace…</p>`;
    try {
      const t = await api.get(id);
      startEdit(t);
      traceMap.fitTo(t.paths);
      showSelection(false);
    } catch (err) {
      showList(failureMessage("Could not open the trace", err));
    }
  } else if (hash === ACCESS_HASH && accessView) {
    closeEditor();
    accessView.show(panel);
    showSelection(false);
  } else {
    showList();
  }
}

/** Runs `leave` at once, or after the user agrees to discard the unsaved changes. */
function leaveEditor(leave: () => void) {
  if (edit?.dirty) {
    edit.confirmLeave = leave;
    render();
    return;
  }
  leave();
}

function go(hash: string) {
  leaveEditor(() => {
    location.hash = hash;
  });
}

window.addEventListener("hashchange", () => {
  if (edit && location.hash === `#/trace/${edit.saved?.id}`) return;
  route();
});

// ---------- List view ----------

/** Says what failed, why, and what to do next. */
function failureMessage(failure: string, err: unknown, nextStep = "Try again."): string {
  const reason = (err as Error).message.replace(/\.$/, "");
  return `${failure}: ${reason}. ${nextStep}`;
}

function listError(message: string) {
  const el = panel.querySelector<HTMLElement>("[data-testid=list-error]");
  if (el) el.textContent = message;
}

/** True only if the server says so. If it does not answer, the access is not known. */
async function isAccessLost(): Promise<boolean> {
  if (!account) return false;
  try {
    return !(await account.hasAccess());
  } catch {
    return false;
  }
}

function closeEditor() {
  edit = null;
  traceMap.drawShapes([], [], "none", []);
  traceMap.drawHandles([], [], null, false);
  traceMap.setLabels(LabelSet.Edit, []);
  drawSelection();
}

async function showList(error?: string) {
  closeEditor();
  panel.innerHTML = `
    <header class="bar"><h1>Traces</h1>
      <div class="row">
        <button data-testid="new-group">New group</button>
        <button class="primary" data-testid="new-trace">New trace</button>
      </div></header>
    <p class="muted measurement" data-testid="selection-totals" hidden></p>
    <div class="row">
      <button data-testid="fit-selection" disabled>Fit to selection</button>
      <button data-testid="select-all" disabled>Select all</button>
      <button data-testid="deselect-all" disabled>Deselect all</button>
    </div>
    <p class="error" data-testid="list-error" role="alert">${error ? esc(error) : ""}</p>
    <div class="confirm" data-testid="damaged-traces" hidden></div>
    <div class="row sort">
      <label>Sort
        <select data-testid="trace-sort">
          <option value="${SortMode.Name}">Name</option>
          <option value="${SortMode.Created}">Created</option>
          <option value="${SortMode.Modified}">Last modified</option>
          <option value="${SortMode.Custom}">Custom</option>
        </select></label>
      <button data-testid="sort-direction"></button>
    </div>
    <ul class="traces" data-testid="trace-list"><li class="muted">Loading…</li></ul>`;
  panel.append(backupPanel);
  $<HTMLButtonElement>("[data-testid=new-trace]").onclick = () => go("#/new");
  $<HTMLButtonElement>("[data-testid=new-group]").onclick = newGroup;
  $<HTMLButtonElement>("[data-testid=fit-selection]").onclick = fitSelection;
  $<HTMLButtonElement>("[data-testid=select-all]").onclick = () => setAll(true);
  $<HTMLButtonElement>("[data-testid=deselect-all]").onclick = () => setAll(false);
  const sortSelect = $<HTMLSelectElement>("[data-testid=trace-sort]");
  sortSelect.value = sortSetting.mode;
  sortSelect.onchange = () => changeSort({ ...sortSetting, mode: sortSelect.value as SortMode });
  $<HTMLButtonElement>("[data-testid=sort-direction]").onclick = () =>
    changeSort({
      ...sortSetting,
      direction: sortSetting.direction === SortDirection.Asc ? SortDirection.Desc : SortDirection.Asc,
    });
  updateSortDirectionButton();
  let traces: TraceSummary[];
  let groupList: TraceGroup[];
  try {
    [traces, groupList] = await Promise.all([api.list(), api.groups()]);
  } catch (err) {
    // The page must not reload while the access check passes, because each reload then fails in the same way.
    if (err instanceof NoAccessError && (await isAccessLost())) {
      // After the reload, the app shows the screen for an account without access.
      if (!edit) location.reload();
      return;
    }
    const failed = panel.querySelector<HTMLElement>("[data-testid=trace-list]");
    if (!failed) return;
    const reason =
      err instanceof NoAccessError ? new Error("The server denied the request for the list") : err;
    failed.innerHTML = `<li class="error">${esc(
      failureMessage("Could not load traces", reason, "Reload the page to try again."),
    )}</li>`;
    return;
  }
  const list = panel.querySelector<HTMLElement>("[data-testid=trace-list]");
  if (!list || edit) return;
  setSummaries(traces);
  setGroups(groupList);
  renderList();
  renderDamagedTraces();
  list.onchange = onListChange;
  list.oninput = onListInput;
  list.onclick = onListClick;
  list.ondragstart = onDragStart;
  list.ondragover = onDragOver;
  list.ondrop = onDrop;
  list.ondragend = () => markDrop(null);
  list.onkeydown = onListKeyDown;
  updateSelectionButtons();
  updateTotals();
  showSelection(false);
  accessView?.loadRequestCountOnce();
}

let totalsRequest = 0;

// The totals come from the server because the covered area needs a union of the rings. A newer call makes
// an older answer stale, so a slow reply cannot overwrite the current selection.
async function updateTotals() {
  const line = panel.querySelector<HTMLElement>("[data-testid=selection-totals]");
  if (!line) return;
  const request = ++totalsRequest;
  if (selected.size === 0) {
    line.hidden = true;
    return;
  }
  try {
    const s = await api.summarize([...selected]);
    if (request !== totalsRequest) return;
    const distanceSummed = Math.abs(s.distanceM - s.coveredDistanceM) > SUMMED_DISTANCE_MIN_DIFF_M;
    const parts = [
      `${s.count} selected`,
      formatDistance(s.coveredDistanceM).primary +
        (distanceSummed ? ` (${formatDistance(s.distanceM).primary} summed)` : ""),
    ];
    if (s.coveredAcres !== null) {
      const summed = s.summedAcres !== null && Math.abs(s.summedAcres - s.coveredAcres) > 0.01;
      parts.push(
        formatAcres(s.coveredAcres) + (summed ? ` (${formatAcres(s.summedAcres as number)} summed)` : ""),
      );
    }
    line.textContent = parts.join(" · ");
    line.hidden = false;
  } catch (err) {
    if (request !== totalsRequest) return;
    line.hidden = true;
    listError(failureMessage("Could not load the totals", err));
  }
}

function updateSelectionButtons() {
  const button = (id: string) => panel.querySelector<HTMLButtonElement>(`[data-testid=${id}]`);
  const fit = button("fit-selection");
  if (fit) fit.disabled = selected.size === 0;
  const can = selectionButtons(
    summaries.map((t) => t.id),
    selected,
  );
  const all = button("select-all");
  if (all) all.disabled = !can.canSelectAll;
  const none = button("deselect-all");
  // Sections count too: the selection can hold only sections.
  if (none) none.disabled = selected.size === 0;
}

async function setAll(on: boolean) {
  if (on) for (const t of summaries) selected.add(t.id);
  else selected.clear();
  // Fit only when traces join, the same as a single checkbox.
  await selectionChanged(on);
}

// Fit only when traces join, so an uncheck does not move the map.
async function selectionChanged(fit: boolean) {
  listError("");
  saveSelection();
  syncChecks();
  updateSelectionButtons();
  updateTotals();
  await showSelection(fit);
}

function syncChecks() {
  for (const box of panel.querySelectorAll<HTMLInputElement>("[data-testid=trace-select]")) {
    const id = box.closest("li")?.dataset.id;
    box.checked = id !== undefined && selected.has(id);
  }
  for (const box of panel.querySelectorAll<HTMLInputElement>("[data-testid=section-select]")) {
    const id = box.closest<HTMLElement>("li")?.dataset.sectionId;
    box.checked = id !== undefined && selected.has(id);
  }
  for (const box of panel.querySelectorAll<HTMLInputElement>("[data-testid=group-select]")) {
    const state = groupCheckState(
      membersOf(groupIdOf(box)).map((t) => t.id),
      selected,
    );
    box.checked = state === "all";
    box.indeterminate = state === "some";
  }
}

function rowTrace(target: EventTarget | null) {
  const input = target as HTMLInputElement;
  const id = input.closest("li")?.dataset.id;
  const trace = summaries.find((t) => t.id === id);
  return trace ? { input, trace } : null;
}

// The color picker fires input while the user drags in it, and change once it closes.
function onListInput(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.type !== "color") return;
  const section = rowSection(input)?.section;
  const trace = rowTrace(input)?.trace;
  if (trace) showTraceColor(trace, input.value);
  const item = section ?? trace;
  if (item) drawSelection(shownItems({ id: item.id, color: input.value }));
}

async function onListChange(e: Event) {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  switch (el.dataset.testid) {
    case "group-select":
      return onGroupCheck(el as HTMLInputElement);
    case "group-menu":
      return onGroupMenu(el as HTMLSelectElement);
    case "trace-menu":
      return onTraceMenu(el as HTMLSelectElement);
    case "section-select":
      return onSectionCheck(el as HTMLInputElement);
    case "section-color":
      return saveSectionColor(el, el.value);
  }
  const row = rowTrace(e.target);
  if (!row) return;
  const { input, trace } = row;
  listError("");
  if (input.type === "checkbox") {
    if (input.checked) selected.add(trace.id);
    else selected.delete(trace.id);
    await selectionChanged(input.checked);
    return;
  }
  if (input.type !== "color") return;
  try {
    const saved = await api.setColor(trace.id, input.value);
    trace.color = saved.color;
  } catch (err) {
    input.value = trace.color;
    listError(failureMessage("Could not save the color", err));
  }
  showTraceColor(trace, trace.color);
  drawSelection();
}

async function onSectionCheck(box: HTMLInputElement) {
  const id = box.closest<HTMLElement>("li")?.dataset.sectionId;
  if (!id) return;
  listError("");
  if (box.checked) selected.add(id);
  else selected.delete(id);
  await selectionChanged(box.checked);
}

// ---------- Damaged traces ----------
// The list leaves out a trace whose stored data is damaged. This box says so, and its owner can delete the trace.

let confirmDeleteDamaged: string | null = null;

function damagedTraceRow({ id, name, isOwned }: DamagedTrace) {
  const label = name === null ? "A trace without a readable name" : `"${esc(name)}"`;
  if (confirmDeleteDamaged === id) {
    return `<li data-damaged-id="${esc(id)}" data-testid="damaged-trace">
      <p>Delete ${label}? You cannot undo this.</p>
      <div class="row end"><button data-testid="damaged-cancel">Cancel</button>
        <button class="danger" data-testid="damaged-delete-yes">Delete trace</button></div></li>`;
  }
  const action = isOwned
    ? `<button class="danger" data-testid="damaged-delete">Delete</button>`
    : `<span>Only its owner can delete it.</span>`;
  return `<li class="row" data-damaged-id="${esc(id)}" data-testid="damaged-trace"><span>${label}</span>${action}</li>`;
}

function renderDamagedTraces() {
  const box = panel.querySelector<HTMLElement>("[data-testid=damaged-traces]");
  if (!box) return;
  const damaged = api.damagedTraces();
  box.hidden = damaged.length === 0;
  box.innerHTML = `<p>The list leaves out these traces, because their stored data is damaged:</p>
    <ul>${damaged.map(damagedTraceRow).join("")}</ul>`;
  box.onclick = (e) => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    const id = button?.closest<HTMLElement>("[data-damaged-id]")?.dataset.damagedId;
    if (!button || !id) return;
    if (button.dataset.testid === "damaged-delete-yes") return deleteDamagedTrace(id);
    confirmDeleteDamaged = button.dataset.testid === "damaged-delete" ? id : null;
    renderDamagedTraces();
  };
}

async function deleteDamagedTrace(id: string) {
  confirmDeleteDamaged = null;
  listError("");
  try {
    await api.remove(id);
  } catch (err) {
    listError(failureMessage("Could not delete the trace", err));
  }
  renderDamagedTraces();
}

// ---------- Sections in the list ----------
// A trace with sections has an arrow like a group. The browser keeps the open traces, the same as the open groups.

const SECTIONS_OPEN_KEY = storageKey("sections-open");
const openSections = new Set<string>(loadIds(SECTIONS_OPEN_KEY));

interface SectionRow {
  trace: TraceSummary;
  section: SectionSummary;
  row: HTMLElement;
}

function rowSection(el: Element): SectionRow | null {
  const row = el.closest<HTMLElement>("li[data-section-id]");
  const traceId = row?.closest<HTMLElement>("li[data-id]")?.dataset.id;
  const trace = summaries.find((t) => t.id === traceId);
  const section = trace?.sections.find((s) => s.id === row?.dataset.sectionId);
  return row && trace && section ? { trace, section, row } : null;
}

const sectionPicker = (row: HTMLElement) =>
  row.querySelector<HTMLInputElement>("[data-testid=section-color]") as HTMLInputElement;
const sectionColorReset = (row: HTMLElement) =>
  row.querySelector<HTMLButtonElement>("[data-testid=section-color-reset]") as HTMLButtonElement;

/** Shows the color of a trace in the rows of its sections that have no own color. */
function showTraceColor(trace: TraceSummary, color: string) {
  for (const row of panel.querySelectorAll<HTMLElement>(`li[data-id="${trace.id}"] li[data-section-id]`)) {
    if (rowSection(row)?.section.color === null) sectionPicker(row).value = color;
  }
}

/** With null, the section uses the color of its trace again. */
async function saveSectionColor(el: Element, color: string | null) {
  const item = rowSection(el);
  if (!item) return;
  const { trace, section, row } = item;
  listError("");
  try {
    const saved = await api.setSectionColor(trace.id, section.id, color);
    section.color = saved.sections.find((s) => s.id === section.id)?.color ?? null;
    // The list is not sorted again here, because a new render closes a picker that the user opened in the meantime.
    trace.updatedAt = saved.updatedAt;
  } catch (err) {
    listError(failureMessage("Could not save the color", err));
  }
  const reset = sectionColorReset(row);
  // A hidden button loses the focus.
  if (document.activeElement === reset) sectionPicker(row).focus();
  reset.hidden = section.color === null;
  sectionPicker(row).value = section.color ?? trace.color;
  drawSelection();
}

function sectionRows(t: TraceSummary) {
  if (t.sections.length === 0) return "";
  const open = openSections.has(t.id);
  const rows = t.sections.map(
    (s) => `<li class="section" data-section-id="${s.id}" data-testid="section-row">
      <input type="checkbox" data-testid="section-select" aria-label="Show ${esc(s.name)} on the map" />
      <input type="color" data-testid="section-color" aria-label="Color of ${esc(s.name)}"
        value="${s.color ?? t.color}" />
      <span class="name" data-testid="section-row-name">${esc(s.name)}</span>
      <button class="reset" data-testid="section-color-reset" title="Use the trace color"
        aria-label="Use the trace color for ${esc(s.name)}" ${s.color === null ? "hidden" : ""}>↺</button>
      <span class="meta"><span data-testid="section-row-area">${formatAcres(s.areaAcres)}</span>
        · ${formatDistance(s.perimeterM).primary}</span></li>`,
  );
  return `<ul class="traces sections" data-testid="trace-sections" ${open ? "" : "hidden"}>${rows.join("")}</ul>`;
}

function sectionsToggle(t: TraceSummary) {
  if (t.sections.length === 0) return "";
  const open = openSections.has(t.id);
  return `<button class="toggle" data-testid="sections-toggle" aria-expanded="${open}"
    aria-label="Expand or collapse the sections of ${esc(t.name)}">${open ? "▾" : "▸"}</button>`;
}

function toggleSections(button: HTMLButtonElement) {
  const row = button.closest<HTMLElement>("li[data-id]");
  const id = row?.dataset.id;
  if (!row || !id) return;
  const open = !openSections.has(id);
  if (open) openSections.add(id);
  else openSections.delete(id);
  saveIds(SECTIONS_OPEN_KEY, openSections);
  button.setAttribute("aria-expanded", String(open));
  button.textContent = open ? "▾" : "▸";
  const list = row.querySelector<HTMLElement>("[data-testid=trace-sections]");
  if (list) list.hidden = !open;
}

// ---------- Groups ----------
// A group has no selected state of its own. Its checkbox shows the selection of its members, and a click on it
// selects or deselects all of them. The browser turns an indeterminate box checked on click, so "some" goes to "all".

const GROUPS_OPEN_KEY = storageKey("groups-open");
const TRACE_DRAG_TYPE = "application/x-map-trace-id";
let groups: TraceGroup[] = [];
const openGroups = new Set<string>(loadIds(GROUPS_OPEN_KEY));
let renamingGroup: string | null = null;
let confirmDeleteGroup: string | null = null;

function sortGroups() {
  groups.sort(
    (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id),
  );
}

function setGroups(list: TraceGroup[]) {
  groups = list;
  sortGroups();
  const ids = new Set(list.map((g) => g.id));
  for (const id of openGroups) if (!ids.has(id)) openGroups.delete(id);
  saveIds(GROUPS_OPEN_KEY, openGroups);
}

function membersOf(groupId: string | undefined) {
  return summaries.filter((t) => t.groupId === groupId);
}

function groupIdOf(el: Element) {
  return el.closest<HTMLElement>("[data-group-id]")?.dataset.groupId;
}

function traceRow(t: TraceSummary) {
  const d = formatDistance(t.distanceM);
  const area =
    t.areaAcres === null ? "" : ` · <span data-testid="trace-item-area">${formatAcres(t.areaAcres)}</span>`;
  const moves = groups
    .filter((g) => g.id !== t.groupId)
    .map((g) => `<option value="${g.id}">Move to ${esc(g.name)}</option>`);
  if (t.groupId) moves.push(`<option value="none">Remove from group</option>`);
  const menu = moves.length
    ? `<select class="menu" data-testid="trace-menu" aria-label="Group of ${esc(t.name)}">
        <option value="" selected>⋯</option>${moves.join("")}</select>`
    : "";
  const handle =
    sortSetting.mode === SortMode.Custom
      ? `<button class="drag" data-testid="trace-drag" title="Drag, or press Alt+Up or Alt+Down"
          aria-label="Move ${esc(t.name)}. Press Alt+Up or Alt+Down.">⋮⋮</button>`
      : "";
  return `<li data-id="${t.id}" draggable="true">${handle}${sectionsToggle(t)}
    <input type="checkbox" data-testid="trace-select" aria-label="Show ${esc(t.name)} on the map" />
    <input type="color" data-testid="trace-color" aria-label="Color of ${esc(t.name)}" value="${t.color}" />
    <a href="#/trace/${t.id}" data-testid="trace-item" draggable="false">
    <span class="name">${esc(t.name)}</span>
    <span class="meta"><span data-testid="trace-item-distance">${d.primary}</span>${area}</span></a>
    ${menu}${sectionRows(t)}</li>`;
}

function groupRow(g: TraceGroup) {
  const members = membersOf(g.id);
  const open = openGroups.has(g.id);
  const name =
    renamingGroup === g.id
      ? `<input class="rename" data-testid="group-name-input" maxlength="200" aria-label="Group name"
          value="${esc(g.name)}" />`
      : `<span class="name" data-testid="group-name">${esc(g.name)}</span>`;
  const confirm =
    confirmDeleteGroup === g.id
      ? `<div class="confirm" data-testid="group-delete-confirm">
          <p>Delete the group "${esc(g.name)}"? Its traces stay and move to Ungrouped.</p>
          <div class="row end">
            <button data-testid="group-delete-cancel">Cancel</button>
            <button class="danger" data-testid="group-delete-yes">Delete group</button>
          </div></div>`
      : "";
  return `<li class="group" data-group-id="${g.id}" data-drop-group="${g.id}" data-testid="group">
    <div class="group-row" data-testid="group-row">
      <button class="toggle" data-testid="group-toggle" aria-expanded="${open}"
        aria-label="Expand or collapse ${esc(g.name)}">${open ? "▾" : "▸"}</button>
      <input type="checkbox" data-testid="group-select" aria-label="Show all traces in ${esc(g.name)} on the map"
        ${members.length ? "" : "disabled"} />
      <span class="folder" aria-hidden="true">📁</span>
      ${name}
      <span class="meta" data-testid="group-count">${members.length}</span>
      <select class="menu" data-testid="group-menu" aria-label="Actions for ${esc(g.name)}">
        <option value="" selected>⋯</option><option value="rename">Rename</option><option value="delete">Delete</option>
      </select>
    </div>
    ${confirm}
    <ul class="traces members" data-testid="group-members" ${open ? "" : "hidden"}>
      ${sortTraces(members, sortSetting).map(traceRow).join("") || `<li class="muted">Empty. Drag a trace here.</li>`}</ul></li>`;
}

function renderList() {
  const list = panel.querySelector<HTMLElement>("[data-testid=trace-list]");
  if (!list) return;
  if (summaries.length === 0 && groups.length === 0) {
    list.innerHTML = `<li class="muted">${
      api.damagedTraces().length ? "No other traces." : 'No traces yet. Click "New trace" to draw one.'
    }</li>`;
    return;
  }
  // A trace whose group was deleted in another tab shows as ungrouped.
  const groupIds = new Set(groups.map((g) => g.id));
  const ungrouped = summaries.filter((t) => !t.groupId || !groupIds.has(t.groupId));
  const empty = groups.length ? `<li class="muted">Drag a trace here to take it out of its group.</li>` : "";
  list.innerHTML = `${groups.map(groupRow).join("")}
    <li class="ungrouped" data-testid="ungrouped" data-drop-group="">
      ${groups.length ? `<p class="heading" data-testid="ungrouped-heading">Ungrouped</p>` : ""}
      <ul class="traces">${sortTraces(ungrouped, sortSetting).map(traceRow).join("") || empty}</ul></li>`;
  syncChecks();
}

async function newGroup() {
  listError("");
  try {
    const g = await api.createGroup("New group");
    groups.push(g);
    sortGroups();
    openGroups.add(g.id);
    saveIds(GROUPS_OPEN_KEY, openGroups);
    startRename(g.id);
  } catch (err) {
    listError(failureMessage("Could not create the group", err));
  }
}

function startRename(id: string) {
  renamingGroup = id;
  confirmDeleteGroup = null;
  renderList();
  const input = panel.querySelector<HTMLInputElement>("[data-testid=group-name-input]");
  if (!input) return;
  input.focus();
  input.select();
  // renderList removes the input, which fires blur, so finish runs once.
  let done = false;
  const finish = async (keep: boolean) => {
    if (done) return;
    done = true;
    const group = groups.find((g) => g.id === id);
    const name = input.value.trim();
    if (keep && group && name && name !== group.name) {
      try {
        group.name = (await api.renameGroup(id, name)).name;
        sortGroups();
      } catch (err) {
        listError(failureMessage("Could not rename the group", err));
      }
    }
    renamingGroup = null;
    renderList();
  };
  input.onkeydown = (e) => {
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  };
  input.onblur = () => finish(true);
}

async function removeGroup(id: string) {
  listError("");
  try {
    await api.removeGroup(id);
  } catch (err) {
    listError(failureMessage("Could not delete the group", err));
    return;
  }
  groups = groups.filter((g) => g.id !== id);
  for (const t of summaries) if (t.groupId === id) t.groupId = null;
  openGroups.delete(id);
  saveIds(GROUPS_OPEN_KEY, openGroups);
  confirmDeleteGroup = null;
  renderList();
}

async function onGroupCheck(box: HTMLInputElement) {
  for (const t of membersOf(groupIdOf(box))) {
    if (box.checked) selected.add(t.id);
    else selected.delete(t.id);
  }
  await selectionChanged(box.checked);
}

function onGroupMenu(menu: HTMLSelectElement) {
  const id = groupIdOf(menu);
  const action = menu.value;
  menu.value = "";
  if (!id) return;
  if (action === "rename") startRename(id);
  else if (action === "delete") {
    confirmDeleteGroup = id;
    renderList();
  }
}

function onTraceMenu(menu: HTMLSelectElement) {
  const row = rowTrace(menu);
  const choice = menu.value;
  menu.value = "";
  if (row && choice) moveTrace(row.trace, choice === "none" ? null : choice);
}

function onListClick(e: MouseEvent) {
  const button = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
  if (button?.dataset.testid === "sections-toggle") return toggleSections(button);
  if (button?.dataset.testid === "section-color-reset") return saveSectionColor(button, null);
  const id = button && groupIdOf(button);
  if (!button || !id) return;
  if (button.dataset.testid === "group-toggle") {
    const open = !openGroups.has(id);
    if (open) openGroups.add(id);
    else openGroups.delete(id);
    saveIds(GROUPS_OPEN_KEY, openGroups);
    button.setAttribute("aria-expanded", String(open));
    button.textContent = open ? "▾" : "▸";
    const members = button.closest("li")?.querySelector<HTMLElement>("[data-testid=group-members]");
    if (members) members.hidden = !open;
  } else if (button.dataset.testid === "group-delete-cancel") {
    confirmDeleteGroup = null;
    renderList();
  } else if (button.dataset.testid === "group-delete-yes") {
    removeGroup(id);
  }
}

// The row moves at once. If the save fails, it moves back.
async function moveTrace(trace: TraceSummary, groupId: string | null) {
  if (trace.groupId === groupId) return;
  listError("");
  const before = trace.groupId;
  trace.groupId = groupId;
  renderList();
  try {
    await api.setGroup(trace.id, groupId);
  } catch (err) {
    trace.groupId = before;
    renderList();
    listError(failureMessage("Could not move the trace", err));
  }
}

function onDragStart(e: DragEvent) {
  const id = (e.target as HTMLElement).closest<HTMLElement>("li[data-id]")?.dataset.id;
  if (!id || !e.dataTransfer) return;
  e.dataTransfer.setData(TRACE_DRAG_TYPE, id);
  e.dataTransfer.effectAllowed = "move";
}

type DropTarget =
  | { kind: "place"; row: HTMLElement; place: "above" | "below" }
  | { kind: "group"; area: HTMLElement };

// Only a trace row from this list is accepted. In Custom, a drop on a trace row puts the trace above or below that
// row, and into the group of that row. Otherwise a drop on a group (its row or its members) moves the trace into
// it, and a drop on the ungrouped area takes it out of its group.
function dropTarget(e: DragEvent): DropTarget | null {
  if (!e.dataTransfer?.types.includes(TRACE_DRAG_TYPE)) return null;
  const el = e.target as HTMLElement;
  const row = el.closest<HTMLElement>("li[data-id]");
  if (row && sortSetting.mode === SortMode.Custom) {
    const box = row.getBoundingClientRect();
    return { kind: "place", row, place: e.clientY < box.top + box.height / 2 ? "above" : "below" };
  }
  const area = el.closest<HTMLElement>("[data-drop-group]");
  return area ? { kind: "group", area } : null;
}

function markDrop(target: DropTarget | null) {
  for (const el of panel.querySelectorAll(".drop-over")) el.classList.remove("drop-over");
  for (const el of panel.querySelectorAll<HTMLElement>("li[data-drop]")) delete el.dataset.drop;
  if (target?.kind === "group") target.area.classList.add("drop-over");
  if (target?.kind === "place") target.row.dataset.drop = target.place;
}

function onDragOver(e: DragEvent) {
  const target = dropTarget(e);
  markDrop(target);
  if (!target || !e.dataTransfer) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
}

function onDrop(e: DragEvent) {
  const target = dropTarget(e);
  markDrop(null);
  if (!target || !e.dataTransfer) return;
  e.preventDefault();
  const trace = summaries.find((t) => t.id === e.dataTransfer?.getData(TRACE_DRAG_TYPE));
  if (!trace) return;
  if (target.kind === "group") {
    moveTrace(trace, target.area.dataset.dropGroup || null);
    return;
  }
  const groupId = target.row.closest<HTMLElement>("[data-drop-group]")?.dataset.dropGroup || null;
  const ids = placeId(shownTraceIds(), trace.id, target.row.dataset.id as string, target.place);
  saveCustomOrder({ ids, trace, groupId });
}

// Alt+Up and Alt+Down move a trace one place inside its own group or the ungrouped list.
function onListKeyDown(e: KeyboardEvent) {
  if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
  const row = (e.target as HTMLElement)
    .closest("[data-testid=trace-drag]")
    ?.closest<HTMLElement>("li[data-id]");
  const trace = summaries.find((t) => t.id === row?.dataset.id);
  if (!row || !trace) return;
  e.preventDefault();
  const up = e.key === "ArrowUp";
  const neighborId = (up ? row.previousElementSibling : row.nextElementSibling)?.getAttribute("data-id");
  if (!neighborId) return;
  const ids = placeId(shownTraceIds(), trace.id, neighborId, up ? "above" : "below");
  saveCustomOrder({ ids, trace, groupId: trace.groupId });
  panel.querySelector<HTMLElement>(`li[data-id="${trace.id}"] [data-testid=trace-drag]`)?.focus();
}

// ---------- Sort ----------
// Kept in localStorage like the selection, so each browser keeps its own choice. The custom order itself is on
// the server. Groups always show in name order. The sort applies inside each group and inside the ungrouped list.

const SORT_KEY = "map-trace.sort";
let sortSetting: SortSetting = loadSortSetting();

function loadSortSetting(): SortSetting {
  try {
    return parseSortSetting(localStorage.getItem(SORT_KEY));
  } catch {
    return parseSortSetting(null);
  }
}

function changeSort(next: SortSetting) {
  sortSetting = next;
  try {
    localStorage.setItem(SORT_KEY, JSON.stringify(next));
  } catch {
    // Storage can be blocked.
  }
  updateSortDirectionButton();
  renderList();
}

function updateSortDirectionButton() {
  const button = panel.querySelector<HTMLButtonElement>("[data-testid=sort-direction]");
  if (!button) return;
  const asc = sortSetting.direction === SortDirection.Asc;
  button.hidden = !sortHasDirection(sortSetting.mode);
  button.textContent = asc ? "↑ Asc" : "↓ Desc";
  button.setAttribute(
    "aria-label",
    asc ? "Sorted ascending. Click to sort descending." : "Sorted descending. Click to sort ascending.",
  );
}

/** Every trace id in display order, members of collapsed groups included. */
function shownTraceIds(): string[] {
  return [...panel.querySelectorAll<HTMLElement>("[data-testid=trace-list] li[data-id]")].map(
    (li) => li.dataset.id as string,
  );
}

// The list changes at once and the saves follow. Saves run one after another, so an older order cannot land after
// a newer one. The server gets every id, so the positions have no gaps or ties. On a failed save the list loads
// again from the server, because a group move and an order can fail apart.
let orderSaves = Promise.resolve();

function saveCustomOrder(move: { ids: string[]; trace: TraceSummary; groupId: string | null }) {
  const { ids, trace, groupId } = move;
  listError("");
  const groupChanged = trace.groupId !== groupId;
  trace.groupId = groupId;
  ids.forEach((id, index) => {
    const t = summaries.find((s) => s.id === id);
    if (t) t.position = index;
  });
  renderList();
  orderSaves = orderSaves.then(async () => {
    try {
      if (groupChanged) await api.setGroup(trace.id, groupId);
      await api.reorder(ids);
    } catch (err) {
      if (!edit) showList(failureMessage("Could not save the order", err));
    }
  });
}

// ---------- Edit view ----------

function toSectionDrafts(sections: Section[]): SectionDraft[] {
  return sections.map((s) => ({ key: s.id, id: s.id, name: s.name, color: s.color, anchor: s.anchor }));
}

const NEW_TRACE = {
  name: "Untitled trace",
  color: UNSAVED_COLOR,
  paths: [],
  dividers: [],
  sections: [],
} satisfies Partial<Trace>;

let sectionKeyCounter = 0;
const newSectionKey = () => `new-${++sectionKeyCounter}`;

/** Opens the editor for a saved trace, or for a new one. */
function startEdit(trace: SavedTrace | null) {
  const { name, color, paths, dividers, sections } = trace ?? NEW_TRACE;
  traceMap.setEditColor(color);
  edit = {
    saved: trace && { id: trace.id, version: trace.version },
    name,
    draft: { ...emptyDraft(), paths, dividers },
    history: [],
    selected: null,
    addingDivider: false,
    sections: toSectionDrafts(sections),
    live: [],
    removed: [],
    confirmRemove: false,
    dirty: false,
    dragging: false,
    confirmLeave: null,
    confirmDelete: false,
    conflict: null,
    saving: false,
    error: null,
    notice: null,
  };
  panel.innerHTML = `
    <header class="bar">
      <button data-testid="back" class="link">&larr; All traces</button>
      <h1>${trace ? "Edit trace" : "New trace"}</h1>
    </header>
    <label class="field">Name <input data-testid="trace-name" maxlength="200" autocomplete="off" /></label>
    <section class="stats" aria-live="polite">
      <div><span class="label" data-testid="distance-label">Distance</span>
        <strong data-testid="distance"></strong>
        <span class="secondary" data-testid="distance-metric"></span></div>
      <div data-testid="area-box"><span class="label" data-testid="area-label">Area</span>
        <strong data-testid="area"></strong></div>
    </section>
    <section class="sections-box" data-testid="sections-box">
      <h2>Sections</h2>
      <table class="sections-table">
        <thead><tr><th>Name</th><th>Area</th><th>Perimeter</th></tr></thead>
        <tbody data-testid="sections"></tbody>
      </table>
    </section>
    <p class="status" data-testid="status"></p>
    <p class="hint" data-testid="hint"></p>
    <div class="row">
      <button data-testid="finish-path" title="Enter">Finish path</button>
      <button data-testid="undo" title="Ctrl/Cmd+Z">Undo</button>
      <button data-testid="delete-point" title="Delete">Delete point</button>
    </div>
    <div class="row" data-testid="divider-tools">
      <button data-testid="add-divider">Add divider</button>
      <button data-testid="delete-divider">Delete divider</button>
    </div>
    <p class="notice" data-testid="notice" role="status"></p>
    <p class="error" data-testid="error" role="alert"></p>
    <div class="row end">
      <button data-testid="delete-trace" class="danger"></button>
      <button data-testid="save" class="primary">Save</button>
    </div>
    <div class="confirm" data-testid="confirm-remove">
      <p data-testid="confirm-remove-text"></p>
      <div class="row end">
        <button data-testid="remove-cancel">Keep editing</button>
        <button data-testid="remove-save" class="danger">Save anyway</button>
      </div>
    </div>
    <div class="confirm" data-testid="confirm-leave">
      <p>Discard unsaved changes?</p>
      <div class="row end">
        <button data-testid="keep-editing">Keep editing</button>
        <button data-testid="discard" class="danger">Discard</button>
      </div>
    </div>
    <div class="confirm" data-testid="conflict" role="alert">
      <p data-testid="conflict-text"></p>
      <div class="row end">
        <button data-testid="conflict-keep">Keep editing</button>
        <button data-testid="conflict-discard" class="danger">Discard my changes and open the saved version</button>
      </div>
    </div>`;
  const nameInput = $<HTMLInputElement>("[data-testid=trace-name]");
  nameInput.value = name;
  nameInput.oninput = () => {
    if (!edit) return;
    edit.name = nameInput.value;
    edit.dirty = true;
    render();
  };
  if (!trace) nameInput.select();
  $<HTMLButtonElement>("[data-testid=back]").onclick = () => go("#/");
  $<HTMLButtonElement>("[data-testid=finish-path]").onclick = () => edit && change(finishActive(edit.draft));
  $<HTMLButtonElement>("[data-testid=add-divider]").onclick = () => {
    if (!edit) return;
    edit.addingDivider = !edit.addingDivider;
    render();
  };
  $<HTMLButtonElement>("[data-testid=delete-divider]").onclick = () => {
    if (edit?.selected?.line === LineKind.Divider) change(deleteDivider(edit.draft, edit.selected.path));
  };
  $<HTMLButtonElement>("[data-testid=remove-cancel]").onclick = () => {
    if (edit) edit.confirmRemove = false;
    render();
  };
  $<HTMLButtonElement>("[data-testid=remove-save]").onclick = () => save(true);
  $<HTMLElement>("[data-testid=sections]").oninput = (e) => {
    const input = e.target as HTMLInputElement;
    const key = input.closest<HTMLElement>("tr")?.dataset.key;
    const section = edit?.sections.find((s) => s.key === key);
    if (!edit || !section) return;
    section.name = input.value;
    edit.dirty = true;
    edit.error = null;
    render();
  };
  $<HTMLButtonElement>("[data-testid=undo]").onclick = undo;
  $<HTMLButtonElement>("[data-testid=delete-point]").onclick = deleteSelected;
  $<HTMLButtonElement>("[data-testid=save]").onclick = () => save(false);
  $<HTMLButtonElement>("[data-testid=delete-trace]").onclick = removeTrace;
  $<HTMLButtonElement>("[data-testid=keep-editing]").onclick = () => {
    if (edit) edit.confirmLeave = null;
    render();
  };
  $<HTMLButtonElement>("[data-testid=conflict-keep]").onclick = () => {
    if (edit) edit.conflict = null;
    render();
  };
  $<HTMLButtonElement>("[data-testid=conflict-discard]").onclick = () => {
    // The address already names this trace. route() does nothing for a trace that is open.
    edit = null;
    route();
  };
  $<HTMLButtonElement>("[data-testid=discard]").onclick = () => {
    const leave = edit?.confirmLeave;
    if (edit) {
      edit.dirty = false;
      edit.confirmLeave = null;
    }
    render();
    leave?.();
  };
  render();
}

function deleteSelected() {
  if (!edit?.selected) return;
  change(deleteVertex(edit.draft, edit.selected));
}

const sameRef = (a: VertexRef | null, b: VertexRef) =>
  a !== null && a.line === b.line && a.path === b.path && a.index === b.index;

// One handle per spot. Where a divider point sits on a ring point or on a point of an earlier divider, only the first
// divider handle shows. A drag of it moves the divider points there and leaves the ring (see moveDividerPoint).
function vertexInfos(d: Draft, selected: VertexRef | null): VertexInfo[] {
  const out: VertexInfo[] = [];
  const dividerPoints = d.dividers.flat();
  d.paths.forEach((path, pi) => {
    // A ring repeats its first point at the end; draw that corner once.
    const n = pathIsClosed(path) ? path.length - 1 : path.length;
    for (let vi = 0; vi < n; vi++) {
      const point = path[vi] as LngLat;
      if (dividerPoints.some((q) => samePoint(q, point))) continue;
      const ref = { line: LineKind.Path, path: pi, index: vi };
      out.push({ ref, point, closable: canCloseAt(d, pi, vi), selected: sameRef(selected, ref) });
    }
  });
  const drawn: LngLat[] = [];
  d.dividers.forEach((line, pi) => {
    line.forEach((point, vi) => {
      if (drawn.some((q) => samePoint(q, point))) return;
      drawn.push(point);
      const ref = { line: LineKind.Divider, path: pi, index: vi };
      out.push({ ref, point, closable: false, selected: sameRef(selected, ref) });
    });
  });
  return out;
}

function segmentInfos(d: Draft): SegmentInfo[] {
  const of = (line: LineKind, paths: Path[]) =>
    paths.flatMap((path, pi) =>
      path.slice(0, -1).map((a, si) => ({ line, path: pi, segment: si, a, b: path[si + 1] as LngLat })),
    );
  return [...of(LineKind.Path, d.paths), ...of(LineKind.Divider, d.dividers)];
}

/** The last point of the line in progress, for the dashed preview line. */
function previewFrom(d: Draft): LngLat | null {
  const line =
    d.activeDivider !== null ? d.dividers[d.activeDivider] : d.active !== null ? d.paths[d.active] : null;
  return line?.[line.length - 1] ?? null;
}

function hintFor(d: Draft, kind: string, addingDivider: boolean): string {
  if (addingDivider) return "Click the boundary or a divider to start the divider.";
  if (d.activeDivider !== null)
    return "Click inside to bend the divider. Click the boundary or another divider to end it.";
  const active = d.active === null ? undefined : d.paths[d.active];
  if (d.paths.length === 0) return "Click the map to start a path.";
  if (active && active.length >= 3)
    return "Click to add points. Click the green first point to close a ring, or press Enter (or double-click) to end the path.";
  if (active) return "Click to add points. Press Enter or double-click to end the path.";
  if (kind === "closed")
    return "Drag a point to move it. Click a + to add a point. Right-click a point to delete it. Click Add divider to split the area into sections.";
  return "Click the map to start a separate path. Drag a point to move it. Click a + to add a point. Right-click a point to delete it.";
}

function statusFor(d: Draft, kind: string, dividerProblem: string | null): string {
  if (dividerProblem) return dividerProblem;
  const paths = savablePaths(d);
  const segments = paths.reduce((n, p) => n + p.length - 1, 0);
  const dividers = finishedDividers(d).length;
  if (kind === "closed" && dividers)
    return `Closed ring · ${segments} segments · ${dividers} divider${dividers === 1 ? "" : "s"}`;
  if (kind === "closed") return `Closed ring · ${segments} segments`;
  if (kind === "self-intersecting") return "Ring crosses itself";
  const s = `${segments} segment${segments === 1 ? "" : "s"}`;
  const p = paths.length === 1 ? "" : ` in ${paths.length} paths`;
  const why =
    paths.length > 1 && paths.some(pathIsClosed) ? " (a ring must be the only path to have an area)" : "";
  return `Open · ${s}${p}${why}`;
}

/** The first divider rule that the finished dividers break, as a message, or null. */
function dividerProblemOf(d: Draft): string | null {
  const problem = findDividerProblem(ringOf(d), finishedDividers(d));
  return problem ? DIVIDER_PROBLEM_MESSAGES[problem] : null;
}

/** Faces of the ring and finished dividers. Null when the dividers break a rule, so the faces are not known. */
function updateSections(e: EditState, dividerProblem: string | null) {
  const ring = ringOf(e.draft);
  const dividers = finishedDividers(e.draft);
  if (dividerProblem || (!ring && dividers.length)) {
    e.live = [];
    e.removed = [];
    return;
  }
  const faces = ring && dividers.length ? computeFaces(ring, dividers) : [];
  const layout = layoutSections(faces, e.sections, newSectionKey);
  e.sections = layout.sections;
  e.live = layout.live;
  e.removed = layout.removed;
}

// The rows are built again only when the set of sections changes, so typing in a name input keeps its focus.
function renderSections(e: EditState) {
  const body = $<HTMLElement>("[data-testid=sections]");
  $("[data-testid=sections-box]").hidden = e.live.length === 0;
  const keys = e.live.map((s) => s.section.key).join(",");
  if (body.dataset.keys !== keys) {
    body.dataset.keys = keys;
    body.innerHTML = e.live
      .map(
        (s) => `<tr data-key="${s.section.key}" data-testid="section">
          <td><input data-testid="section-name" maxlength="200" aria-label="Section name" /></td>
          <td data-testid="section-area"></td><td data-testid="section-perimeter"></td></tr>`,
      )
      .join("");
  }
  for (const s of e.live) {
    const row = body.querySelector<HTMLElement>(`tr[data-key="${s.section.key}"]`);
    if (!row) continue;
    const input = row.querySelector<HTMLInputElement>("input") as HTMLInputElement;
    if (document.activeElement !== input) input.value = s.section.name;
    (row.querySelector("[data-testid=section-area]") as HTMLElement).textContent = formatAcres(s.areaAcres);
    (row.querySelector("[data-testid=section-perimeter]") as HTMLElement).textContent = formatDistance(
      s.perimeterM,
    ).primary;
  }
  traceMap.setLabels(
    LabelSet.Edit,
    e.live.map((s) => ({
      text: s.section.name,
      measurement: formatAcres(s.areaAcres),
      at: s.section.anchor,
    })),
  );
}

function render() {
  if (!edit) return;
  const d = edit.draft;
  const m = measure(savablePaths(d));
  const dividerProblem = dividerProblemOf(d);
  updateSections(edit, dividerProblem);
  const fill: FillState =
    m.kind === "closed" ? "closed" : m.kind === "self-intersecting" ? "invalid" : "none";
  traceMap.drawShapes(
    d.paths,
    d.dividers,
    fill,
    edit.live.map(({ face, section }) => ({ ring: face, ownColor: section.color })),
  );
  if (!edit.dragging) {
    const drawing = edit.addingDivider || d.activeDivider !== null;
    // While a divider is drawn, + handles would take the clicks that should snap onto a line.
    traceMap.drawHandles(vertexInfos(d, edit.selected), drawing ? [] : segmentInfos(d), previewFrom(d), true);
  }

  const divided = finishedDividers(d).length > 0;
  const dist = formatDistance(m.distanceM + traceDistanceM(finishedDividers(d)));
  $("[data-testid=distance-label]").textContent = divided ? "Total fence" : "Distance";
  $("[data-testid=distance]").textContent = dist.primary;
  $("[data-testid=distance-metric]").textContent = dist.secondary;
  $("[data-testid=area-box]").hidden = m.areaAcres === null;
  $("[data-testid=area-label]").textContent = divided ? "Total area" : "Area";
  $("[data-testid=area]").textContent = m.areaAcres === null ? "" : formatAcres(m.areaAcres);
  renderSections(edit);
  const status = $("[data-testid=status]");
  status.textContent = statusFor(d, m.kind, dividerProblem);
  status.dataset.kind = dividerProblem ? "invalid-dividers" : m.kind;
  $("[data-testid=hint]").textContent = hintFor(d, m.kind, edit.addingDivider);
  $<HTMLButtonElement>("[data-testid=finish-path]").disabled = d.active === null && d.activeDivider === null;
  $<HTMLButtonElement>("[data-testid=undo]").disabled = edit.history.length === 0;
  $<HTMLButtonElement>("[data-testid=delete-point]").disabled = edit.selected === null;
  $("[data-testid=divider-tools]").hidden = !ringOf(d) && d.dividers.length === 0;
  const add = $<HTMLButtonElement>("[data-testid=add-divider]");
  add.disabled = !edit.addingDivider && !canAddDivider(d);
  add.textContent = edit.addingDivider ? "Cancel divider" : "Add divider";
  $<HTMLButtonElement>("[data-testid=delete-divider]").disabled = edit.selected?.line !== LineKind.Divider;
  $("[data-testid=notice]").textContent = edit.notice ?? "";
  $("[data-testid=error]").textContent = edit.error ?? "";
  const save = $<HTMLButtonElement>("[data-testid=save]");
  save.disabled = edit.saving;
  save.textContent = edit.saving ? "Saving…" : edit.dirty || !edit.saved ? "Save" : "Saved";
  const del = $<HTMLButtonElement>("[data-testid=delete-trace]");
  del.hidden = edit.saved === null;
  del.textContent = edit.confirmDelete ? "Click again to delete" : "Delete trace";
  $("[data-testid=confirm-leave]").hidden = edit.confirmLeave === null;
  $("[data-testid=conflict]").hidden = edit.conflict === null;
  $("[data-testid=conflict-text]").textContent =
    `${edit.conflict ?? ""} Your changes are not saved, but they are still here.`;
  $("[data-testid=confirm-remove]").hidden = !edit.confirmRemove;
  $("[data-testid=confirm-remove-text]").textContent =
    `Save deletes these sections: ${edit.removed.map((r) => `"${r.name}"`).join(", ")}. Save anyway?`;
}

/** `confirmed` is true when the user already agreed that the save deletes sections. */
async function save(confirmed: boolean) {
  if (!edit || edit.saving) return;
  edit.draft = finishActive(edit.draft);
  edit.addingDivider = false;
  render();
  const name = edit.name.trim();
  const paths = savablePaths(edit.draft);
  const dividers = edit.draft.dividers;
  const problem = !name
    ? "Enter a name."
    : paths.length === 0
      ? "Draw at least one segment."
      : measure(paths).kind === "self-intersecting"
        ? "Ring crosses itself. Move or delete a point so no edges cross, then save."
        : (dividerProblemOf(edit.draft) ??
          (edit.live.some((s) => !s.section.name.trim()) ? "Enter a name for every section." : null));
  if (problem) {
    edit.error = problem;
    render();
    return;
  }
  if (edit.removed.length > 0 && !confirmed) {
    edit.confirmRemove = true;
    render();
    return;
  }
  edit.confirmRemove = false;
  edit.saving = true;
  edit.error = null;
  edit.notice = null;
  edit.conflict = null;
  render();
  const current = edit;
  const body = {
    name,
    paths,
    dividers,
    sections: current.live.map(({ section: s }) => ({
      ...(s.id ? { id: s.id } : {}),
      name: s.name.trim(),
      anchor: s.anchor,
    })),
  };
  try {
    const t = current.saved ? await api.update(current.saved, body) : await api.create(body);
    current.saved = { id: t.id, version: t.version };
    current.sections = toSectionDrafts(t.sections);
    if (edit === current) traceMap.setEditColor(t.color);
    current.dirty = false;
    current.notice = "Saved.";
    // replaceState does not fire hashchange, so the editor stays as it is.
    history.replaceState(null, "", `#/trace/${t.id}`);
    const title = panel.querySelector("h1");
    if (title) title.textContent = "Edit trace";
  } catch (err) {
    if (err instanceof TraceConflictError) current.conflict = err.message;
    else current.error = `Save failed: ${(err as Error).message}`;
  } finally {
    current.saving = false;
    render();
  }
}

async function removeTrace() {
  if (!edit?.saved) return;
  if (!edit.confirmDelete) {
    edit.confirmDelete = true;
    render();
    return;
  }
  try {
    await api.remove(edit.saved.id);
    edit.dirty = false;
    location.hash = "#/";
  } catch (err) {
    edit.error = `Delete failed: ${(err as Error).message}`;
    render();
  }
}

document.addEventListener("keydown", (e) => {
  if (!edit) return;
  const inField = e.target instanceof HTMLInputElement;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !inField) {
    e.preventDefault();
    undo();
  } else if (e.key === "Escape" && !inField && edit.addingDivider) {
    edit.addingDivider = false;
    render();
  } else if ((e.key === "Enter" || e.key === "Escape") && !inField) {
    change(finishActive(edit.draft));
  } else if ((e.key === "Delete" || e.key === "Backspace") && !inField && edit.selected) {
    e.preventDefault();
    deleteSelected();
  }
});

traceMap.ready.then(route);

import { formatAcres, formatDistance, measure, type Path } from "@map-trace/geo";
import { api, type TraceSummary } from "./api.ts";
import {
  acceptsNewPoints,
  addPoint,
  canCloseAt,
  closeRing,
  type Draft,
  deletePoint,
  emptyDraft,
  finishPath,
  insertPoint,
  movePoint,
  pathIsClosed,
  savablePaths,
} from "./editor.ts";
import { type FillState, type ShownTrace, TraceMap, UNSAVED_COLOR, type VertexInfo } from "./map.ts";
import { selectionButtons } from "./selection.ts";
import "./style.css";

// A second click this close to the last point ends the path (this is how double-click works).
const FINISH_TOLERANCE_PX = 8;

interface EditState {
  id: string | null;
  name: string;
  draft: Draft;
  history: Draft[];
  selected: { path: number; index: number } | null;
  dirty: boolean;
  dragging: boolean;
  confirmLeave: string | null;
  confirmDelete: boolean;
  saving: boolean;
  error: string | null;
  notice: string | null;
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const panel = $<HTMLElement>("#panel");

let edit: EditState | null = null;

const traceMap = new TraceMap($<HTMLElement>("#map"), {
  onMapClick(p, px) {
    if (!edit) return;
    const d = edit.draft;
    const path = d.active === null ? undefined : d.paths[d.active];
    const last = path?.[path.length - 1];
    if (last && traceMap.pixelDistance(last, px) < FINISH_TOLERANCE_PX) {
      change(finishPath(d));
      return;
    }
    if (!acceptsNewPoints(d)) {
      flash("This trace is a closed ring. Drag, add, or delete its points to change it.");
      return;
    }
    change(addPoint(d, p));
  },
  onVertexClick(pi, vi) {
    if (!edit) return;
    const d = edit.draft;
    if (canCloseAt(d, pi, vi)) return change(closeRing(d));
    const path = d.paths[pi] ?? [];
    if (d.active === pi && vi === path.length - 1) return change(finishPath(d));
    edit.selected = { path: pi, index: vi };
    render();
  },
  onVertexDelete(pi, vi) {
    if (edit) change(deletePoint(edit.draft, pi, vi));
  },
  onVertexDragStart() {
    if (!edit) return;
    edit.history.push(edit.draft);
    edit.dragging = true;
  },
  onVertexDrag(pi, vi, p) {
    if (!edit) return;
    edit.draft = movePoint(edit.draft, pi, vi, p);
    edit.dirty = true;
    render();
  },
  onVertexDragEnd() {
    if (!edit) return;
    edit.dragging = false;
    render();
  },
  onMidpointClick(pi, si, p) {
    if (edit) change(insertPoint(edit.draft, pi, si, p));
  },
});
traceMap.map.on("zoomend", () => edit && !edit.dragging && render());
// Playwright reads the drawn features through this handle, because the map draws to a canvas.
(window as unknown as { __mapTrace: unknown }).__mapTrace = traceMap.map;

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
    code === 1 ? "Location is blocked. Allow it in the browser settings." : "Could not get your location.",
  );
});
// MapLibre checks the Permissions API first, so it leaves the button on in a browser that has
// that API but no geolocation. It also fires no error event, so set the state and message here.
if (!("geolocation" in navigator)) {
  toast("This browser has no location support.");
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
// localStorage, like the overlay toggle, so it survives a reload.

const SELECTION_KEY = "map-trace.selection";
const selected = new Set<string>(loadSelection());
let summaries: TraceSummary[] = [];
// The list has no points, so the paths of selected traces come from GET /api/traces/:id.
const pathCache = new Map<string, { updatedAt: string; paths: Path[] }>();

function loadSelection(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(SELECTION_KEY) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function saveSelection() {
  try {
    localStorage.setItem(SELECTION_KEY, JSON.stringify([...selected]));
  } catch {
    // Storage can be blocked.
  }
}

function setSummaries(traces: TraceSummary[]) {
  summaries = traces;
  const ids = new Set(traces.map((t) => t.id));
  for (const id of selected) if (!ids.has(id)) selected.delete(id);
  saveSelection();
}

async function loadSelectedPaths() {
  const missing = summaries.filter(
    (t) => selected.has(t.id) && pathCache.get(t.id)?.updatedAt !== t.updatedAt,
  );
  await Promise.all(
    missing.map(async (t) => {
      const full = await api.get(t.id);
      pathCache.set(t.id, { updatedAt: full.updatedAt, paths: full.paths });
    }),
  );
}

function shownTraces(): ShownTrace[] {
  return summaries.flatMap((t) => {
    const paths = pathCache.get(t.id)?.paths;
    // The editor draws the trace it has open.
    if (!selected.has(t.id) || !paths || t.id === edit?.id) return [];
    return [{ id: t.id, color: t.color, isClosed: t.isClosed, paths }];
  });
}

function drawSelection() {
  traceMap.drawSelection(shownTraces());
}

function fitSelection() {
  const paths = shownTraces().flatMap((t) => t.paths);
  traceMap.fitTo(paths);
}

async function showSelection(fit: boolean) {
  drawSelection();
  try {
    // Opening the editor straight from a link skips the list, so nothing knows the selected traces yet.
    if (summaries.length === 0 && selected.size > 0) setSummaries(await api.list());
    await loadSelectedPaths();
  } catch (err) {
    listError(`Could not load a selected trace: ${(err as Error).message}`);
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

async function route() {
  const hash = location.hash || "#/";
  const m = hash.match(/^#\/trace\/([0-9a-f-]+)$/);
  if (hash === "#/new") {
    startEdit(null, "Untitled trace", UNSAVED_COLOR, emptyDraft());
    showSelection(false);
  } else if (m?.[1]) {
    const id = m[1];
    if (edit?.id === id) return;
    panel.innerHTML = `<p class="muted">Loading trace…</p>`;
    try {
      const t = await api.get(id);
      startEdit(t.id, t.name, t.color, { paths: t.paths, active: null });
      traceMap.fitTo(t.paths);
      showSelection(false);
    } catch (err) {
      showList(`Could not open the trace: ${(err as Error).message}`);
    }
  } else {
    showList();
  }
}

function go(hash: string) {
  if (edit?.dirty) {
    edit.confirmLeave = hash;
    render();
    return;
  }
  location.hash = hash;
}

window.addEventListener("hashchange", () => {
  if (edit && location.hash === `#/trace/${edit.id}`) return;
  route();
});

// ---------- List view ----------

function listError(message: string) {
  const el = panel.querySelector<HTMLElement>("[data-testid=list-error]");
  if (el) el.textContent = message;
}

async function showList(error?: string) {
  edit = null;
  traceMap.drawShapes([], "none");
  traceMap.drawHandles([], null, [], false);
  drawSelection();
  panel.innerHTML = `
    <header class="bar"><h1>Traces</h1>
      <button class="primary" data-testid="new-trace">New trace</button></header>
    <p class="muted" data-testid="selection-totals" hidden></p>
    <div class="row">
      <button data-testid="fit-selection" disabled>Fit to selection</button>
      <button data-testid="select-all" disabled>Select all</button>
      <button data-testid="deselect-all" disabled>Deselect all</button>
    </div>
    <p class="error" data-testid="list-error" role="alert">${error ? esc(error) : ""}</p>
    <ul class="traces" data-testid="trace-list"><li class="muted">Loading…</li></ul>`;
  $<HTMLButtonElement>("[data-testid=new-trace]").onclick = () => go("#/new");
  $<HTMLButtonElement>("[data-testid=fit-selection]").onclick = fitSelection;
  $<HTMLButtonElement>("[data-testid=select-all]").onclick = () => setAll(true);
  $<HTMLButtonElement>("[data-testid=deselect-all]").onclick = () => setAll(false);
  let traces: TraceSummary[];
  try {
    traces = await api.list();
  } catch (err) {
    $("[data-testid=trace-list]").innerHTML =
      `<li class="error">Could not load traces: ${esc((err as Error).message)}</li>`;
    return;
  }
  const list = panel.querySelector<HTMLElement>("[data-testid=trace-list]");
  if (!list || edit) return;
  setSummaries(traces);
  list.innerHTML = traces.length
    ? traces
        .map((t) => {
          const d = formatDistance(t.distanceM);
          const area =
            t.areaAcres === null
              ? ""
              : ` · <span data-testid="trace-item-area">${formatAcres(t.areaAcres)}</span>`;
          return `<li data-id="${t.id}">
            <input type="checkbox" data-testid="trace-select" aria-label="Show ${esc(t.name)} on the map"
              ${selected.has(t.id) ? "checked" : ""} />
            <input type="color" data-testid="trace-color" aria-label="Color of ${esc(t.name)}" value="${t.color}" />
            <a href="#/trace/${t.id}" data-testid="trace-item">
            <span class="name">${esc(t.name)}</span>
            <span class="meta"><span data-testid="trace-item-distance">${d.primary}</span>${area}</span></a></li>`;
        })
        .join("")
    : `<li class="muted">No traces yet. Click "New trace" to draw one.</li>`;
  list.onchange = onListChange;
  list.oninput = onListInput;
  updateSelectionButtons();
  updateTotals();
  showSelection(false);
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
    const parts = [`${s.count} selected`, formatDistance(s.distanceM).primary];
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
    listError(`Could not load the totals: ${(err as Error).message}`);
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
  if (none) none.disabled = !can.canDeselectAll;
}

async function setAll(on: boolean) {
  listError("");
  if (on) for (const t of summaries) selected.add(t.id);
  else selected.clear();
  for (const box of panel.querySelectorAll<HTMLInputElement>("[data-testid=trace-select]")) box.checked = on;
  saveSelection();
  updateSelectionButtons();
  updateTotals();
  // Fit only when traces join, the same as a single checkbox.
  await showSelection(on);
}

function rowTrace(target: EventTarget | null) {
  const input = target as HTMLInputElement;
  const id = input.closest("li")?.dataset.id;
  const trace = summaries.find((t) => t.id === id);
  return trace ? { input, trace } : null;
}

// The color picker fires input while the user drags in it, and change once it closes.
function onListInput(e: Event) {
  const row = rowTrace(e.target);
  if (row?.input.type !== "color") return;
  traceMap.drawSelection(
    shownTraces().map((t) => (t.id === row.trace.id ? { ...t, color: row.input.value } : t)),
  );
}

async function onListChange(e: Event) {
  const row = rowTrace(e.target);
  if (!row) return;
  const { input, trace } = row;
  listError("");
  if (input.type === "checkbox") {
    if (input.checked) selected.add(trace.id);
    else selected.delete(trace.id);
    saveSelection();
    updateSelectionButtons();
    updateTotals();
    // Fit only when a trace joins, so unchecking one does not move the map.
    await showSelection(input.checked);
    return;
  }
  try {
    const saved = await api.setColor(trace.id, input.value);
    trace.color = saved.color;
  } catch (err) {
    input.value = trace.color;
    listError(`Could not save the color: ${(err as Error).message}`);
  }
  drawSelection();
}

// ---------- Edit view ----------

function startEdit(id: string | null, name: string, color: string, draft: Draft) {
  traceMap.setEditColor(color);
  edit = {
    id,
    name,
    draft,
    history: [],
    selected: null,
    dirty: false,
    dragging: false,
    confirmLeave: null,
    confirmDelete: false,
    saving: false,
    error: null,
    notice: null,
  };
  panel.innerHTML = `
    <header class="bar">
      <button data-testid="back" class="link">&larr; All traces</button>
      <h1>${id ? "Edit trace" : "New trace"}</h1>
    </header>
    <label class="field">Name <input data-testid="trace-name" maxlength="200" autocomplete="off" /></label>
    <section class="stats" aria-live="polite">
      <div><span class="label">Distance</span>
        <strong data-testid="distance"></strong>
        <span class="secondary" data-testid="distance-metric"></span></div>
      <div data-testid="area-box"><span class="label">Area</span>
        <strong data-testid="area"></strong></div>
    </section>
    <p class="status" data-testid="status"></p>
    <p class="hint" data-testid="hint"></p>
    <div class="row">
      <button data-testid="finish-path" title="Enter">Finish path</button>
      <button data-testid="undo" title="Ctrl/Cmd+Z">Undo</button>
      <button data-testid="delete-point" title="Delete">Delete point</button>
    </div>
    <p class="notice" data-testid="notice" role="status"></p>
    <p class="error" data-testid="error" role="alert"></p>
    <div class="row end">
      <button data-testid="delete-trace" class="danger"></button>
      <button data-testid="save" class="primary">Save</button>
    </div>
    <div class="confirm" data-testid="confirm-leave">
      <p>Discard unsaved changes?</p>
      <div class="row end">
        <button data-testid="keep-editing">Keep editing</button>
        <button data-testid="discard" class="danger">Discard</button>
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
  if (!id) nameInput.select();
  $<HTMLButtonElement>("[data-testid=back]").onclick = () => go("#/");
  $<HTMLButtonElement>("[data-testid=finish-path]").onclick = () => edit && change(finishPath(edit.draft));
  $<HTMLButtonElement>("[data-testid=undo]").onclick = undo;
  $<HTMLButtonElement>("[data-testid=delete-point]").onclick = deleteSelected;
  $<HTMLButtonElement>("[data-testid=save]").onclick = save;
  $<HTMLButtonElement>("[data-testid=delete-trace]").onclick = removeTrace;
  $<HTMLButtonElement>("[data-testid=keep-editing]").onclick = () => {
    if (edit) edit.confirmLeave = null;
    render();
  };
  $<HTMLButtonElement>("[data-testid=discard]").onclick = () => {
    const target = edit?.confirmLeave ?? "#/";
    if (edit) edit.dirty = false;
    location.hash = target;
  };
  render();
}

function deleteSelected() {
  if (!edit?.selected) return;
  change(deletePoint(edit.draft, edit.selected.path, edit.selected.index));
}

function vertexInfos(d: Draft, selected: EditState["selected"]): VertexInfo[] {
  const out: VertexInfo[] = [];
  d.paths.forEach((path, pi) => {
    // A ring repeats its first point at the end; draw that corner once.
    const n = pathIsClosed(path) ? path.length - 1 : path.length;
    for (let vi = 0; vi < n; vi++) {
      out.push({
        path: pi,
        index: vi,
        closable: canCloseAt(d, pi, vi),
        selected: selected?.path === pi && selected.index === vi,
      });
    }
  });
  return out;
}

function hintFor(d: Draft, kind: string): string {
  const active = d.active === null ? undefined : d.paths[d.active];
  if (d.paths.length === 0) return "Click the map to start a path.";
  if (active && active.length >= 3)
    return "Click to add points. Click the green first point to close a ring, or press Enter (or double-click) to end the path.";
  if (active) return "Click to add points. Press Enter or double-click to end the path.";
  if (kind === "closed")
    return "Drag a point to move it. Click a + to add a point. Right-click a point to delete it.";
  return "Click the map to start a separate path. Drag a point to move it. Click a + to add a point. Right-click a point to delete it.";
}

function statusFor(d: Draft, kind: string): string {
  const paths = savablePaths(d);
  const segments = paths.reduce((n, p) => n + p.length - 1, 0);
  if (kind === "closed") return `Closed ring · ${segments} segments`;
  if (kind === "self-intersecting") return "Ring crosses itself";
  const s = `${segments} segment${segments === 1 ? "" : "s"}`;
  const p = paths.length === 1 ? "" : ` in ${paths.length} paths`;
  const why =
    paths.length > 1 && paths.some(pathIsClosed) ? " (a ring must be the only path to have an area)" : "";
  return `Open · ${s}${p}${why}`;
}

function render() {
  if (!edit) return;
  const d = edit.draft;
  const m = measure(savablePaths(d));
  const fill: FillState =
    m.kind === "closed" ? "closed" : m.kind === "self-intersecting" ? "invalid" : "none";
  traceMap.drawShapes(d.paths, fill);
  if (!edit.dragging) traceMap.drawHandles(d.paths, d.active, vertexInfos(d, edit.selected), true);

  const dist = formatDistance(m.distanceM);
  $("[data-testid=distance]").textContent = dist.primary;
  $("[data-testid=distance-metric]").textContent = dist.secondary;
  $("[data-testid=area-box]").hidden = m.areaAcres === null;
  $("[data-testid=area]").textContent = m.areaAcres === null ? "" : formatAcres(m.areaAcres);
  const status = $("[data-testid=status]");
  status.textContent = statusFor(d, m.kind);
  status.dataset.kind = m.kind;
  $("[data-testid=hint]").textContent = hintFor(d, m.kind);
  $<HTMLButtonElement>("[data-testid=finish-path]").disabled = d.active === null;
  $<HTMLButtonElement>("[data-testid=undo]").disabled = edit.history.length === 0;
  $<HTMLButtonElement>("[data-testid=delete-point]").disabled = edit.selected === null;
  $("[data-testid=notice]").textContent = edit.notice ?? "";
  $("[data-testid=error]").textContent = edit.error ?? "";
  const save = $<HTMLButtonElement>("[data-testid=save]");
  save.disabled = edit.saving;
  save.textContent = edit.saving ? "Saving…" : edit.dirty || !edit.id ? "Save" : "Saved";
  const del = $<HTMLButtonElement>("[data-testid=delete-trace]");
  del.hidden = edit.id === null;
  del.textContent = edit.confirmDelete ? "Click again to delete" : "Delete trace";
  $("[data-testid=confirm-leave]").hidden = edit.confirmLeave === null;
}

async function save() {
  if (!edit || edit.saving) return;
  const name = edit.name.trim();
  const paths = savablePaths(edit.draft);
  const problem = !name
    ? "Enter a name."
    : paths.length === 0
      ? "Draw at least one segment."
      : measure(paths).kind === "self-intersecting"
        ? "Ring crosses itself. Move or delete a point so no edges cross, then save."
        : null;
  if (problem) {
    edit.error = problem;
    render();
    return;
  }
  edit.draft = finishPath(edit.draft);
  edit.saving = true;
  edit.error = null;
  render();
  const current = edit;
  try {
    const t = current.id ? await api.update(current.id, name, paths) : await api.create(name, paths);
    current.id = t.id;
    if (edit === current) traceMap.setEditColor(t.color);
    current.dirty = false;
    current.notice = "Saved.";
    // replaceState does not fire hashchange, so the editor stays as it is.
    history.replaceState(null, "", `#/trace/${t.id}`);
    const title = panel.querySelector("h1");
    if (title) title.textContent = "Edit trace";
  } catch (err) {
    current.error = `Save failed: ${(err as Error).message}`;
  } finally {
    current.saving = false;
    render();
  }
}

async function removeTrace() {
  if (!edit?.id) return;
  if (!edit.confirmDelete) {
    edit.confirmDelete = true;
    render();
    return;
  }
  try {
    await api.remove(edit.id);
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
  } else if ((e.key === "Enter" || e.key === "Escape") && !inField) {
    change(finishPath(edit.draft));
  } else if ((e.key === "Delete" || e.key === "Backspace") && !inField && edit.selected) {
    e.preventDefault();
    deleteSelected();
  }
});

traceMap.ready.then(route);

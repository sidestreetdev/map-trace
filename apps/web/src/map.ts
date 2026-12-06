import type { LngLat, Path } from "@map-trace/geo";
import {
  type GeoJSONSource,
  GeolocateControl,
  type IControl,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";

// MapLibre looks for its worker next to its own module file. After bundling,
// that file is gone, so give it the URL Vite emits for the worker.
setWorkerUrl(workerUrl);

import type { FeatureCollection } from "geojson";

const OVERLAY_KEY = "map-trace.overlay";
// Esri place tiles hold names only to zoom 15 (zoom 16 is blank outside a few big cities). MapLibre stretches zoom 15
// tiles above that. At the default zoom 16 few place names fall in view, so road tiles (roads and road names, which
// stay filled to about zoom 19) join the overlay. Both layers share one toggle.
const OVERLAY_LAYERS = [
  { id: "overlay-roads", service: "World_Transportation", maxzoom: 19 },
  { id: "overlay-places", service: "World_Boundaries_and_Places", maxzoom: 15 },
];
const ESRI_REFERENCE = "https://server.arcgisonline.com/ArcGIS/rest/services/Reference";

function overlayVisibility(): "visible" | "none" {
  try {
    return localStorage.getItem(OVERLAY_KEY) === "0" ? "none" : "visible";
  } catch {
    return "visible";
  }
}

/** Button that turns the boundaries and place names layer on and off. The choice survives a reload. */
class OverlayControl implements IControl {
  private el = document.createElement("div");
  // Kept here too, so the toggle still works when storage is blocked.
  private visible = overlayVisibility() === "visible";

  onAdd(map: MapLibreMap) {
    this.el.className = "maplibregl-ctrl maplibregl-ctrl-group";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "overlay-toggle";
    button.dataset.testid = "overlay-toggle";
    button.title = "Boundaries and place names";
    button.setAttribute("aria-label", button.title);
    button.textContent = "Aa";
    button.setAttribute("aria-pressed", String(this.visible));
    button.addEventListener("click", () => {
      this.visible = !this.visible;
      try {
        localStorage.setItem(OVERLAY_KEY, this.visible ? "1" : "0");
      } catch {
        // Storage can be blocked.
      }
      for (const l of OVERLAY_LAYERS) {
        map.setLayoutProperty(l.id, "visibility", this.visible ? "visible" : "none");
      }
      button.setAttribute("aria-pressed", String(this.visible));
    });
    this.el.append(button);
    return this.el;
  }

  onRemove() {
    this.el.remove();
  }
}

// Esri World Imagery needs no API key. Esri's terms require this attribution.
const SATELLITE_STYLE = {
  version: 8 as const,
  sources: {
    satellite: {
      type: "raster" as const,
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution:
        'Imagery &copy; <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics, and the GIS User Community',
    },
    ...Object.fromEntries(
      OVERLAY_LAYERS.map((l) => [
        l.id,
        {
          type: "raster" as const,
          tiles: [`${ESRI_REFERENCE}/${l.service}/MapServer/tile/{z}/{y}/{x}`],
          tileSize: 256,
          maxzoom: l.maxzoom,
          attribution: "Labels &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors",
        },
      ]),
    ),
  },
  layers: [
    { id: "satellite", type: "raster" as const, source: "satellite" },
    // Raster layers take no clicks, so map clicks still add points. Trace layers are added on load, above these.
    ...OVERLAY_LAYERS.map((l) => ({
      id: l.id,
      type: "raster" as const,
      source: l.id,
      layout: { visibility: overlayVisibility() },
    })),
  ],
};

export const DEFAULT_VIEW = { center: [-93.625, 42.03] as LngLat, zoom: 16 };

// A new trace has no color until the API picks one on the first save.
export const UNSAVED_COLOR = "#facc15";

export interface ShownTrace {
  id: string;
  color: string;
  isClosed: boolean;
  paths: Path[];
}

export type FillState = "none" | "closed" | "invalid";

export interface VertexInfo {
  path: number;
  index: number;
  closable: boolean;
  selected: boolean;
}

export interface MapHandlers {
  onMapClick(p: LngLat, px: { x: number; y: number }): void;
  onVertexClick(path: number, index: number): void;
  onVertexDelete(path: number, index: number): void;
  onVertexDragStart(): void;
  onVertexDrag(path: number, index: number, p: LngLat): void;
  onVertexDragEnd(): void;
  onMidpointClick(path: number, segment: number, p: LngLat): void;
}

const emptyFc = (): FeatureCollection => ({ type: "FeatureCollection", features: [] });

export class TraceMap {
  readonly map: MapLibreMap;
  readonly ready: Promise<void>;
  readonly locate: GeolocateControl;
  private markers: Marker[] = [];
  private preview: LngLat | null = null;
  private lastPaths: Path[] = [];
  private lastActive: number | null = null;
  private draggedAt = 0;
  private editColor = UNSAVED_COLOR;
  private lastShown: ShownTrace[] = [];

  constructor(
    container: HTMLElement,
    private handlers: MapHandlers,
  ) {
    this.map = new MapLibreMap({
      container,
      style: SATELLITE_STYLE,
      center: DEFAULT_VIEW.center,
      zoom: DEFAULT_VIEW.zoom,
      maxZoom: 21,
      doubleClickZoom: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    });
    this.map.addControl(new NavigationControl({ showCompass: false }), "top-right");
    this.map.addControl(new OverlayControl(), "top-right");
    this.map.addControl(new ScaleControl({ unit: "imperial" }), "bottom-right");

    // One-shot: centers once and shows a dot. No tracking, so it never feeds the trace editor.
    this.locate = new GeolocateControl({
      positionOptions: { enableHighAccuracy: true },
      trackUserLocation: false,
    });
    this.map.addControl(this.locate, "top-right");

    this.ready = new Promise((resolve) => {
      this.map.on("load", () => {
        this.addLayers();
        resolve();
      });
    });

    this.map.on("click", (e) => {
      // Clicks on point and + handles bubble up to the map; those handles act on their own.
      if (e.originalEvent.target !== this.map.getCanvas()) return;
      handlers.onMapClick([e.lngLat.lng, e.lngLat.lat], e.point);
    });
    this.map.on("mousemove", (e) => {
      if (this.lastActive === null) return;
      this.preview = [e.lngLat.lng, e.lngLat.lat];
      this.drawPreview();
    });
    this.map.getCanvas().addEventListener("mouseleave", () => {
      this.preview = null;
      this.drawPreview();
    });
  }

  private addLayers() {
    const m = this.map;
    // Selected traces go first, so the trace in the editor draws on top of them.
    m.addSource("selection", { type: "geojson", data: emptyFc() });
    m.addLayer({
      id: "selection-fill",
      type: "fill",
      source: "selection",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "fill-color": ["get", "color"], "fill-opacity": 0.2 },
    });
    m.addLayer({
      id: "selection-casing",
      type: "line",
      source: "selection",
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#111827", "line-width": 5, "line-opacity": 0.6 },
    });
    m.addLayer({
      id: "selection-lines",
      type: "line",
      source: "selection",
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ["get", "color"], "line-width": 3 },
    });
    m.addSource("fill", { type: "geojson", data: emptyFc() });
    m.addSource("lines", { type: "geojson", data: emptyFc() });
    m.addSource("preview", { type: "geojson", data: emptyFc() });
    m.addLayer({
      id: "fill",
      type: "fill",
      source: "fill",
      paint: {
        "fill-color": ["match", ["get", "state"], "invalid", "#ef4444", this.editColor],
        "fill-opacity": 0.25,
      },
    });
    m.addLayer({
      id: "lines-casing",
      type: "line",
      source: "lines",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#111827", "line-width": 5, "line-opacity": 0.6 },
    });
    m.addLayer({
      id: "lines",
      type: "line",
      source: "lines",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": this.editColor, "line-width": 3 },
    });
    m.addLayer({
      id: "preview",
      type: "line",
      source: "preview",
      paint: { "line-color": this.editColor, "line-width": 2, "line-dasharray": [2, 2] },
    });
    this.drawShapes(this.lastPaths, "none");
    this.drawSelection(this.lastShown);
  }

  /** Sets the color of the trace in the editor. */
  setEditColor(color: string) {
    this.editColor = color;
    if (!this.map.getLayer("lines")) return;
    this.map.setPaintProperty("lines", "line-color", color);
    this.map.setPaintProperty("preview", "line-color", color);
    this.map.setPaintProperty("fill", "fill-color", ["match", ["get", "state"], "invalid", "#ef4444", color]);
  }

  /** Draws the selected traces, each in its own color. */
  drawSelection(traces: ShownTrace[]) {
    this.lastShown = traces;
    this.map.getSource<GeoJSONSource>("selection")?.setData({
      type: "FeatureCollection",
      features: traces.flatMap((t) => [
        ...(t.isClosed && t.paths[0]
          ? [
              {
                type: "Feature" as const,
                properties: { id: t.id, color: t.color },
                geometry: { type: "Polygon" as const, coordinates: [t.paths[0]] },
              },
            ]
          : []),
        ...t.paths.map((p) => ({
          type: "Feature" as const,
          properties: { id: t.id, color: t.color },
          geometry: { type: "LineString" as const, coordinates: p },
        })),
      ]),
    });
  }

  /** Redraws lines and fill only. Cheap enough to call on every drag frame. */
  drawShapes(paths: Path[], fill: FillState) {
    this.lastPaths = paths;
    const lines = this.map.getSource<GeoJSONSource>("lines");
    if (!lines) return;
    lines.setData({
      type: "FeatureCollection",
      features: paths
        .filter((p) => p.length >= 2)
        .map((p) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: p } })),
    });
    const ring = paths[0];
    this.map.getSource<GeoJSONSource>("fill")?.setData(
      fill === "none" || !ring
        ? emptyFc()
        : {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                properties: { state: fill },
                geometry: { type: "Polygon", coordinates: [ring] },
              },
            ],
          },
    );
    this.drawPreview();
  }

  private drawPreview() {
    const src = this.map.getSource<GeoJSONSource>("preview");
    if (!src) return;
    const path = this.lastActive === null ? undefined : this.lastPaths[this.lastActive];
    const last = path?.[path.length - 1];
    src.setData(
      this.preview && last
        ? {
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: [last, this.preview] },
          }
        : emptyFc(),
    );
  }

  /** Rebuilds the point and + handles. Not called during a drag, so the dragged handle survives. */
  drawHandles(paths: Path[], active: number | null, vertices: VertexInfo[], editable: boolean) {
    this.lastActive = active;
    if (active === null) this.preview = null;
    for (const m of this.markers) m.remove();
    this.markers = [];
    if (!editable) return;

    for (const v of vertices) {
      const p = paths[v.path]?.[v.index];
      if (!p) continue;
      const el = document.createElement("button");
      el.type = "button";
      el.className = `vertex${v.closable ? " closable" : ""}${v.selected ? " selected" : ""}`;
      el.dataset.testid = "vertex";
      el.dataset.path = String(v.path);
      el.dataset.index = String(v.index);
      el.title = v.closable ? "Click to close the ring" : "Drag to move. Right-click to delete.";
      el.setAttribute("aria-label", el.title);
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        // A drag ends with a click on the same element; do not treat it as a click.
        if (Date.now() - this.draggedAt < 300) return;
        this.handlers.onVertexClick(v.path, v.index);
      });
      el.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.handlers.onVertexDelete(v.path, v.index);
      });
      const marker = new Marker({ element: el, draggable: true }).setLngLat(p).addTo(this.map);
      marker.on("dragstart", () => this.handlers.onVertexDragStart());
      marker.on("drag", () => {
        const ll = marker.getLngLat();
        this.handlers.onVertexDrag(v.path, v.index, [ll.lng, ll.lat]);
      });
      marker.on("dragend", () => {
        this.draggedAt = Date.now();
        this.handlers.onVertexDragEnd();
      });
      this.markers.push(marker);
    }

    paths.forEach((path, pi) => {
      for (let si = 0; si < path.length - 1; si++) {
        const a = path[si] as LngLat;
        const b = path[si + 1] as LngLat;
        // The midpoint in screen space, so the + sits on the drawn line.
        const pa = this.map.project(a);
        const pb = this.map.project(b);
        if (Math.hypot(pa.x - pb.x, pa.y - pb.y) < 30) continue;
        const ll = this.map.unproject([(pa.x + pb.x) / 2, (pa.y + pb.y) / 2]);
        const mid: LngLat = [ll.lng, ll.lat];
        const el = document.createElement("button");
        el.type = "button";
        el.className = "midpoint";
        el.textContent = "+";
        el.dataset.testid = "midpoint";
        el.dataset.path = String(pi);
        el.dataset.segment = String(si);
        el.title = "Click to add a point here";
        el.setAttribute("aria-label", el.title);
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          this.handlers.onMidpointClick(pi, si, mid);
        });
        this.markers.push(new Marker({ element: el }).setLngLat(mid).addTo(this.map));
      }
    });
  }

  fitTo(paths: Path[]) {
    const pts = paths.flat();
    if (pts.length === 0) return;
    const lngs = pts.map((p) => p[0]);
    const lats = pts.map((p) => p[1]);
    this.map.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      { padding: 80, maxZoom: 18, duration: 0 },
    );
  }

  pixelDistance(a: LngLat, b: { x: number; y: number }): number {
    const pa = this.map.project(a);
    return Math.hypot(pa.x - b.x, pa.y - b.y);
  }
}

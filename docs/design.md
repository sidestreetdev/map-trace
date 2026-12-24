# Design choices

Why map-trace is built the way it is. Back to the [README](../README.md).

- Map: MapLibre GL JS with Esri World Imagery tiles. The tiles are free and need no API key. The map shows the
  attribution that Esri requires.
- Overlay: Esri `Reference/World_Boundaries_and_Places` and `Reference/World_Transportation` raster tiles. They match
  the imagery, need no API key, and show the attribution that Esri requires. The places tiles hold names only to zoom
  15, so MapLibre stretches them above that. At the default zoom 16 few place names are in view, so the road tiles
  (road names hold to about zoom 19) join the overlay under the same toggle.
- Web: Vite and plain TypeScript, served by nginx. The UI is one map and one panel, so a UI framework adds weight
  with no benefit. nginx also sends `/api` to the API, so the browser sees one origin.
- Look: the Side Street kit gives the colors, the fonts, and the signpost. The panel follows the light or dark mode of
  your system. The colors of the traces and the map handles stay the same in both modes. `apps/web/src/side-street.css`
  is a copy from the kit, so do not edit it here.
- Math: GeographicLib (`geographiclib-geodesic`) in `packages/geo`. It gives geodesic distance and area on the WGS84
  ellipsoid. The browser and the API run the same code.
- API: Node.js, Fastify, and `pg`. It is a small JSON API with request schema validation.
- Database: PostgreSQL 17 with PostGIS. Each trace is a `MultiLineString` in SRID 4326. Tests use PostGIS to
  cross-check the stored numbers.

The API calculates distance, ring state, and acres again on every save. It does not trust numbers from the browser. The
browser calculates them too, but only to show live values while you draw.

The self-crossing test (rule 4) uses flat math on longitude and latitude. At field scale, a geodesic and a flat line
differ by much less than one click. The app does not support traces that cross the 180° meridian.

Sections come from the faces of the drawing of the ring and the dividers (a planar subdivision). This model has no
gaps and no overlaps, and a shared fence is stored once. Separate field polygons need exact snapping, and the app
then must find overlaps and gaps. The browser computes the faces with a walk around the planar graph in
`packages/geo`, to show live areas. The API does not use the faces from the browser. It computes them with PostGIS
`ST_Node` and `ST_Polygonize` and measures them with GeographicLib, the same as the other numbers.

The `db` image adds the Debian PostGIS package to `postgres:17`. The `postgis/postgis` image has no arm64 build.

# map-trace

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
  <img src="assets/logo-light.svg" alt="map-trace street sign" height="200">
</picture>

map-trace is a web app to trace lines on a satellite map. A trace is a set of line segments. The app stores the total
distance of every trace. If the segments of a trace form one closed ring, the app also stores the area in acres. You
can divide a closed ring into sections with divider lines, for example a property into fields. A shared fence then
counts once.

## Run it

You need Docker with Docker Compose.

```sh
make up      # build and start; open http://localhost:8080
make logs    # follow the logs
make down    # stop; saved traces stay
make clean   # stop and DELETE all saved traces
```

To use a different port, set `WEB_PORT`, for example `make up WEB_PORT=9000`. Run `make help` to see all targets.

## Use it

1. Click "New trace" and type a name.
2. Click the map to add points. Each new point adds a segment.
3. To end a path, press Enter, double-click, or click "Finish path". Your next click starts a separate path that does
   not connect to the first.
4. To close a ring, click the first point of the path (it turns green after 3 points). The panel then shows the area.
5. Click "Save".

To edit a saved trace, click it in the list. In the editor, you can do these things:

- Drag a point to move it.
- Click a `+` handle on a segment to add a point there.
- Right-click a point to delete it. You can also click the point and press Delete.
- Press Ctrl+Z or Cmd+Z to undo.

To center the map on where you are, click the location button under the zoom buttons. The map moves to your position
once and shows a dot there. It does not follow you, and it does not add a point to a trace. This needs the location
permission in your browser. Browsers allow geolocation only on HTTPS or on `localhost`, so the button does not work on
a plain `http://` address of another host. If you block location, or the browser has no geolocation, the button turns
off and the app shows a short message.

The panel shows distance in feet below 0.1 mile, and in miles above that. Meters or kilometers show below in small text.
Area shows in acres.

## Show several traces at once

Each row in the trace list has a checkbox and a color dot.

1. To show a trace on the map, select its checkbox. You can select as many traces as you want. Each trace draws in
   its own color. A closed ring also shows a light fill in that color.
2. When you select a trace, the map moves to show all selected traces. To do this again later, click "Fit to
   selection".
3. To change the color of a trace, click its color dot and pick a color. The app saves the color when the picker
   closes.

To show every trace, click "Select all". The map then moves to show them all. To hide every trace, click "Deselect
all". The map does not move. If every trace is selected, or the list is empty, "Select all" is off. If no trace is
selected, "Deselect all" is off.

When at least one trace or section is selected, a line under the list header shows the totals of the selection, for
example `3 selected · 1.25 mi · 41.8 ac`. The line has the number of selected traces and sections, the covered fence
length, and the covered area in acres. The line hides when nothing is selected.

The covered fence length is the length of the union of the selected lines. Thus a fence that two selected sections
share counts once. If the plain sum of the distances differs from the covered length by more than 1 ft, the line also
shows the sum, for example `1.25 mi (1.60 mi summed)`.

Traces can overlap. For example, a "Farm" trace can enclose several field traces. The covered area is the area of the
union of the closed rings, so an overlap counts once. If the plain sum of the areas differs from the covered area by
more than 0.01 ac, the line also shows the sum, for example `41.8 ac (58.3 ac summed)`. A trace and its sections
cover the same ground, so the covered area counts it once when you select both. Open traces add to the distance but
not to the area. If no selected trace is closed, the line shows no acres.

The API computes the covered area and the covered fence length with PostGIS. `POST /api/traces/summary` takes
`{ "ids": [...] }` (1 to 1000 different UUIDs of traces or sections) and returns `count`, `distanceM`, `summedAcres`,
`coveredAcres`, and `coveredDistanceM`. For a section, `distanceM` adds its perimeter. Ids that match no trace and no
section are ignored. The line updates when you change the selection and when the list loads again after a save or a delete.

The app keeps the selection in `localStorage` (key `map-trace.selection`). Thus the selection stays when you open a
trace in the editor, when you go back, and when you reload the page. Each browser has its own selection.

The color is part of the trace and is stored in the database. Thus all browsers show the same color. A new trace gets
a random color from a palette of 10 bright colors that show well on satellite imagery. The app picks a color that no
other trace uses, while such a color remains. The palette has no white, because the overlay draws place names and
borders in white. Traces that existed before colors got palette colors in the order that they were made.

The editor draws the open trace in its color. A new trace is yellow until the first save gives it a color. Other
selected traces stay on the map while you edit, so you can draw next to them.

## Group traces

A group is a folder in the trace list. A trace is in one group or in no group. Groups have no nested groups.

1. To make a group, click "New group". Type a name and press Enter.
2. To add a trace to a group, use the `⋯` menu on the trace row and pick "Move to" and the group name. You can also
   drag the trace row onto the group.
3. To take a trace out of a group, pick "Remove from group" in the same menu. You can also drag the trace row onto
   the "Ungrouped" heading or the ungrouped list below it.
4. To move a trace to a different group, pick the other group in the menu, or drag it onto the other group.
5. To rename or delete a group, use the `⋯` menu on the group row. When you delete a group, its traces stay. They
   move to the ungrouped list.

Click the arrow on a group row to expand or collapse the group. The browser keeps the open groups in `localStorage`
(key `map-trace.groups-open`). A new group starts open.

Each group row has a checkbox. Select it to select every trace in the group. Clear it to deselect every trace in the
group. To show only some traces of a group, expand the group and clear the checkboxes of the traces that you do not
want. If only some traces in a group are selected, the group checkbox shows a dash (the indeterminate state). A click
on a box in this state selects every trace in the group. The group checkbox is off for an empty group.

A group has no selection of its own. The selection is a set of traces, so "Select all", "Deselect all", the totals,
and the map work the same as without groups.

Groups show in name order, and case does not matter. Inside each group and in the ungrouped list, traces show in
the order that the "Sort" menu picks (see "Sort the trace list").
The database stores the groups and the group of each trace. Thus all browsers show the same groups.

## Sort the trace list

Use the "Sort" menu above the trace list to pick the order:

- Name: by trace name, A to Z. Upper and lower case count as the same letter.
- Created: by the time that you first saved the trace.
- Last modified: by the time of the last save. This is the default.
- Custom: your own order.

For Name, Created, and Last modified, click the button next to the menu to change between ascending and descending.
Custom has no such button.

Groups always show in name order. The sort applies inside each group and inside the ungrouped list.

In Custom, each row has a handle (`⋮⋮`) on the left. Drag the row up or down and drop it on the upper or lower half
of another trace row. The trace goes above or below that row. If that row is in a different group, the trace also
moves into that group. A drop on a group row moves the trace into the group, the same as in the other sort modes. You
can also focus the handle with Tab and press Alt+Up or Alt+Down to move the trace one place in its group. A new trace
goes to the top of the custom order.

The server stores the custom order, so all browsers show the same order. The browser keeps the sort choice and the
direction in `localStorage` (key `map-trace.sort`). Thus each browser has its own sort choice. A sort change does not
change the selection, the colors, or the totals.

`PUT /api/traces/order` takes `{ "ids": [...] }` (1 to 10000 different UUIDs) and sets the custom order to that list.
The browser sends every trace id in the full display order, across all groups. Ids that match no trace are ignored. A
reorder does not change `updatedAt`.

## Boundaries and place names

The map draws country and state or province borders, place names (countries, states, cities, towns), and roads with
road names on top of the imagery. Esri decides which names show at each zoom level, so names appear and disappear as you
zoom. Traces draw above this overlay, and the overlay does not take clicks.

Click the "Aa" button below the zoom buttons to turn the overlay off and on. It is on by default. The browser keeps your
choice in `localStorage` (key `map-trace.overlay`), so it survives a reload.

## The closed-ring rule

These four rules decide if a trace is closed. All four must be true.

1. The trace has exactly one path.
2. The path has at least 4 points: 3 different corners, plus the first point again at the end.
3. The last point is exactly equal to the first point. To close a ring, you click the first point, and the UI copies it
   exactly. Thus exact equality is safe.
4. No two edges of the ring cross or touch, except where neighbor edges share a corner.

If rules 1 to 3 are true and rule 4 is false, the ring crosses itself. The UI blocks the save and shows "Ring crosses
itself". The API also rejects such a trace with HTTP 422.

All other traces are open. An open trace stores only its total distance.

Two separate paths that touch end to end do not make a ring (rule 1). To get an area, draw the ring as one path.

When you delete a corner of a ring, the ring stays closed if 3 or more corners remain. With fewer corners, it becomes an
open path.

## Divide a trace into sections

A divider is an open line inside a closed ring. The dividers cut the ring into sections. Sections never overlap, and
their areas add up to the area of the ring. Two neighbor sections share the divider between them. The trace name is
the label of the whole shape, and each section has its own name.

1. Open a closed trace in the editor and click "Add divider".
2. Click on the boundary (the ring) or on another divider to start the divider. A click within 12 px snaps onto the
   line.
3. Click inside the ring to bend the divider.
4. Click on the boundary or on another divider to end the divider. You can also press Enter,
   but a divider end that touches nothing blocks the save.
5. Type a name for each section in the "Sections" table, and click "Save".

The panel shows each section live with its area and its perimeter, and the map shows each name at a point inside the
section. For a divided trace, the panel shows "Total fence" (the ring plus every divider, each counted once) and
"Total area".

To change a divider, you can do these things:

- Drag a divider point to move it. If you drop a divider end near the boundary or another divider, it snaps onto that
  line.
- Click a `+` handle on a divider to add a point.
- Right-click a divider point to delete it.
- Click a divider point and click "Delete divider" to delete the whole divider.

When you drag a ring corner, the divider ends on that corner move with it. A divider end shows one square handle on
the ring. A drag of that handle moves the divider end, not the ring. To move a ring corner that has a divider end on
it, first move the divider end to a different point.

### Section rules

The editor and the API use these rules. The API rejects dividers that break a rule with HTTP 422.

1. Dividers need a trace that is one closed ring.
2. A divider has at least 2 points. Two points in a row are not at the same place. The two ends are different points.
3. Each divider end is exactly a point of the ring or a point of another divider. When the editor snaps an end onto a
   line between two points, it adds that point to the line too. Thus the divider and the line share one exact
   coordinate.
4. All other divider points are inside the ring, not on it. A divider touches the ring only at its ends.
5. Two lines meet only at a point that both have. A divider that crosses another divider without a shared point is
   blocked, not split. To make a cross, end one divider on the other, then start a new divider at that point.
6. Every divider connects to the ring through a chain of dividers. A group of dividers that touch only each other
   gives the message "Divider must connect to the boundary."

A trace with no dividers has no sections.

### Section names

Each section stores an anchor, which is a point inside the section. After each save, the API computes the sections
again from the ring and the dividers. Each stored section gets the face that holds its anchor. Thus a section keeps
its name when you move a divider. The editor moves an anchor away from a divider that comes close to it.

A new section gets the name "Section N", with the lowest free number. If you delete a divider, two sections become
one. The older section keeps its name, and the API deletes the other one. Before such a save, the editor asks you to
agree, and it shows the names of the sections that the save deletes.

In the trace list, a trace with sections has an arrow. Click it to show the sections as rows under the trace. The
browser keeps the open traces in `localStorage` (key `map-trace.sections-open`). Each section row has a checkbox. A
selected section draws as its own polygon in the color of its trace. The section names show on the map when the trace
or the section is selected. "Select all" selects traces only. A section stays in its trace, so the group of a section
is the group of its trace.

## Design choices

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

### API

| Method and path          | Result                                                             |
| ------------------------ | ------------------------------------------------------------------ |
| `GET /api/traces`        | List of traces with their `sections`, without points               |
| `GET /api/traces/:id`    | One trace with its `paths`, `dividers`, and `sections`             |
| `POST /api/traces`       | Create from `{ "name": "...", "paths": [[[lng, lat], ...], ...] }` |
| `PUT /api/traces/:id`    | Replace the name, paths, and dividers                              |
| `PATCH /api/traces/:id`  | Change only `color` or `groupId`, or both, without the points      |
| `PUT /api/traces/order`  | Set the custom order, from `{ "ids": [...] }`                      |
| `DELETE /api/traces/:id` | Delete                                                             |
| `GET /api/groups`        | List of groups in name order                                       |
| `POST /api/groups`       | Create from `{ "name": "..." }`                                    |
| `PATCH /api/groups/:id`  | Rename, from `{ "name": "..." }`                                   |
| `DELETE /api/groups/:id` | Delete the group. Its traces stay, with no group                   |
| `GET /api/health`        | Health check                                                       |

Every trace has a `color` in the form `#rrggbb`. The API stores it in lowercase and rejects other forms with HTTP
400. `POST` and `PUT` take an optional `color`. If `POST` has no color, the API picks one. If `PUT` has no color, the
color does not change. `PATCH` does not change `updatedAt`, so a color change does not move the trace in the Last
modified order.

`POST` and `PUT` take an optional `dividers` list in the same form as `paths`. If it is missing, the trace has no
dividers. `distanceM` is the total fence: the paths plus the dividers. They also take an optional `sections` list of
`{ "id": "...", "name": "...", "anchor": [lng, lat] }`. Leave out `id` for a new section. If the list is there, the
API deletes the stored sections that it does not name, and it renames and moves the anchors of the others. If the
list is missing, the stored sections stay. A section id of another trace gives HTTP 422.

In `GET /api/traces`, each trace has `sections`: a list of `{ id, name, areaAcres, perimeterM }` in creation order.
`GET /api/traces/:id` adds `anchor` and `ring` (the closed ring of the section) to each section. A trace with no
dividers has `"dividers": []` and `"sections": []`.

Every trace has a `groupId`. If the trace is in no group, `groupId` is `null`. `PATCH` with `{ "groupId": null }`
takes the trace out of its group. `PATCH` with the id of a group that does not exist gives HTTP 404. A group name has 1 to
200 characters.

### Configuration

All configuration comes from environment variables, so the images can run on any container host.

| Variable            | Service | Default                                              |
| ------------------- | ------- | ---------------------------------------------------- |
| `DATABASE_URL`      | api     | (required)                                           |
| `PORT`              | api     | `3000`                                               |
| `API_UPSTREAM`      | web     | `http://api:3000`                                    |
| `WEB_PORT`          | compose | `8080`                                               |
| `DB_PORT`           | compose | `5433` (bound to 127.0.0.1, used by `make test-api`) |
| `POSTGRES_PASSWORD` | compose | `maptrace`                                           |

## Test it

You need Node.js 22 or later on your computer to run the tests. First run `make install` to install packages and the
Playwright browser.

```sh
make test      # unit tests: geo math, closed-ring rule, divider rules, editor, formats, sort
make test-api  # API tests against PostGIS (starts the stack)
make e2e       # Playwright tests in Chromium (starts the stack)
make lint      # Biome and TypeScript checks
```

The unit tests compare the math against fixed values from sources outside this code. Each value has a comment that names
its source: the GeographicLib documentation, the WGS84 definition, or a one-time PostGIS query.

The Playwright tests block the Esri tiles. They click by pixel on the map and read the numbers in the side panel,
so they pass offline. They delete the traces that they make. The location tests set a fixed position and a
fixed permission state, so they need no real GPS.

## Project layout

```
packages/geo   geodesic math, closed-ring rule, divider rules, section faces, unit formats (shared)
apps/api       Fastify API, SQL migrations, integration tests
apps/web       map UI, editor state, nginx configuration
db             PostGIS database image
e2e            Playwright tests
```

---

<img src="apps/web/public/side-street-footer.svg" alt="" height="80">

A Side Street project

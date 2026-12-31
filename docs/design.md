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

`packages/core` does the work of the API in plain TypeScript, for a later move to browser code with Firestore. It
calculates sections with `computeFaces` and selection totals with JSTS (a JavaScript geometry library). Its tests compare
the results with fixed PostGIS values. The API uses only the color logic of this package today. The web app uses only
its types.

The `db` image adds the Debian PostGIS package to `postgres:17`. The `postgis/postgis` image has no arm64 build.

## Access model

This model is for a later version that keeps traces in Firestore. The current app has no login. The browser will talk to
Firestore directly, so the security rules in `packages/firestore/firestore.rules` are the only protection of the data.

A person logs in with Google. The rules use only a verified address, in lowercase. The document `config/access` holds the
mode of the app. In `list` mode, only the accounts in `access` can use the app. In `open` mode, each Google account can.
An admin changes the mode and the list. An admin cannot change their own access, so at least one admin always remains.
A person without access can store one access request, and only admins can list the requests.

Each trace has one owner and three lists of addresses:

| Action                                    | Reader | Editor | Manager | Owner |
| ----------------------------------------- | ------ | ------ | ------- | ----- |
| See the trace                             | Yes    | Yes    | Yes     | Yes   |
| Edit the trace                            | No     | Yes    | Yes     | Yes   |
| Change the readers, editors, and managers | No     | No     | Yes     | Yes   |
| Delete the trace                          | No     | No     | No      | Yes   |

Nobody can change the owner. An admin has no special access to traces. The order and the groups of traces are private to
each person.

The rules also check the stored data:

- A document has exactly the expected fields, with the correct types and size limits.
- Each save adds 1 to `version`. If a different device saved first, the rules reject the save.
- `createdAt` never changes. `updatedAt` is the time of the save. A change of only the color or the sharing can keep the
  old `updatedAt`, because the trace itself did not change.
- A new trace can have old dates, because an import restores a backup. No date can be in the future.

The rules have limits. They do not calculate geometry, so a person with changed browser code can store wrong numbers in
a trace that they can edit. Rules have no loops, so they check the number of sections but not the fields of each one.

Firestore bills each document that the rules read. The rules make the checks that need no read first. A listed account
costs one read for each request, and other accounts cost two.

## Firestore store

The store in `apps/web/src/firestore-api.ts` is for the same later version. It uses Firestore Lite, the small Firestore
library with no cache and no live updates. If there is no network, a call fails, and the user sees the reason.

The free plan has a daily limit for reads, so the store keeps the loaded traces in memory:

- The first call loads all traces that the person can see, their groups, and their order.
- `list` and `groups` load everything again after 5 minutes.
- `get` reads the one trace again after 30 seconds, so the user does not start to edit an old version. The app calls
  `get` twice when it opens a trace. The second call does not read the trace again, because a newer version must not
  replace the opened one unseen.
- An unknown trace id and a rejected change also cause a load.
- A document is parsed again only if its version changed.

A save sends the version that the user opened, plus 1. The rules give the same error for a version conflict, a missing
role, and a deleted trace. After this error, the store loads the list again and compares it to find the reason. A color
change in the same tab does not cause a conflict with an open trace. A color change in a different tab does.

Changes of the order and the groups run in transactions, so two tabs do not lose the changes of each other. If both
tabs change the order, the last one wins.

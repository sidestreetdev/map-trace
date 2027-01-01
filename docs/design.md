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

## Section colors

A section has its own color or none. Without one, the app uses the color of the trace. Thus a section follows its trace,
and a change of the trace color needs no write for each section.

A save in the editor does not send the section colors. The store finds the color of each section by its id. Thus an
editor that was open during a color change cannot replace the new color. In PostGIS the column is `NULL` if a section has
no color. In Firestore the field is missing, so documents from before this feature stay valid.

A change of a section color sets "Last modified", but a change of the trace color does not. The Firestore rules accept a
change of the sections only with a new `updatedAt`, and the API does the same. The list applies a new "Last modified"
order the next time that it draws all rows. If it did this at once, it would close a color picker that the user opened
during the save.

Two sections with different colors can share a fence. Each section with its own color draws a line on its own inner side
of the fence, so the fence shows both colors side by side. The map moves the line by a few pixels on the screen, and the
stored points stay the same. A section without its own color shows the line of the trace on its side. On the outer
boundary, a thin edge of the trace color stays outside the section color.

## GitHub Pages

The publish workflow calls the CI workflow and waits for it. The checks and the publish step are thus one run of one
commit, and a failed check stops the publish. Only one run is active at a time. If a newer push arrives, it replaces a
run that still waits. The replaced commit then has no CI result of its own.

GitHub Pages has no server rules. The differences from nginx are small:

- The browser keeps each file for 10 minutes. After that, it asks Pages for a newer file. A new version can thus take
  10 minutes to show. In that time, an old page can ask for a script that no longer exists. A later reload corrects
  this.
- An unknown path gives a 404 page, not the app. The app uses only the path `/` with a `#` route, so its links work.
- Pages has no `/api` proxy. The published site does not need one, because it uses [Google login and Firestore](#login).

## Access model

This model is for the version with login, which keeps traces in Firestore. `make up` starts the version without login.
The browser talks to Firestore directly, so the security rules in `packages/firestore/firestore.rules` are the only
protection of the data.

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
- `createdAt` never changes. `updatedAt` is the time of the save. A change of only the color of the trace or the
  sharing can keep the old `updatedAt`, because the trace itself did not change.
- A new trace can have old dates, because an import restores a backup. No date can be in the future.

The rules have limits. They do not calculate geometry, so a person with changed browser code can store wrong numbers in
a trace that they can edit. Rules have no loops, so they check the number of sections but not the fields of each one.

Firestore bills each document that the rules read. The rules make the checks that need no read first. A listed account
costs one read for each request, and other accounts cost two.

## Access requests

A person without access writes one document in `accessRequests`. Admins decide in the app. There is no server, so the app
sends no email.

Each decision is a transaction that reads the request and the access entry before it writes. A plain batch is not
sufficient, because an approve after a decline still gives access. With the transaction, the second admin gets a message.
An approve of an account that already has a role keeps this role.

After a decline, the request is gone, and the person sees the button to ask again. The app does not name the reason.

The session gives the functions for admins only to an admin, so for other people the link and the address `#/access` do
nothing. This only keeps the screen simple. The security rules are the protection.

These reads count for the daily limit:

- A page load of an admin adds two reads: one for the count of the requests, and one for the check in the rules. For
  other people, a page load adds none, because the app already reads the role.
- The "No access" screen adds one read for each check.
- The access screen reads each account and at most 100 requests at a time. Each Google account can write a request, so
  without this limit, a stranger can make the screen expensive.

## Login

A build has one of three login modes. `apps/web/vite.config.ts` reads the mode from the build variables:

| Variables                                                                                                    | Mode                                       |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| None                                                                                                         | No login, HTTP API                         |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, and `VITE_FIREBASE_APP_ID` | Google login, Firestore                    |
| The emulator variables of `make dev`                                                                         | Google login, Firestore, and fake accounts |

If only a part of a set has values, or if both sets have values, the build fails. Without this check, a mistake can
publish a site without login or with the fake accounts. The app loads the Firebase code only in a mode with login.

- The login uses a popup, because Safari blocks the storage that a redirect needs.
- After the login, the app reads the access documents of the account. An account without access gets its own screen. A
  network error gets a different screen, with a button to try again.
- If the server denies the list later, the app checks the access again. It reloads the page only if the access is gone.
  Otherwise it shows an error, because an automatic reload can repeat without an end and use up the daily limit.
- After a sign-out or an account change, each open tab reloads. Only a reload makes sure that no data of the earlier
  account stays in memory. A network error or a failed refresh of the login token causes no reload.
- With login, the `localStorage` keys of the selection, the open groups, and the open sections end with the user id. The
  list removes unknown ids from these keys, so with a common key, one account changes the view of the other. The keys
  hold only ids and stay after a sign-out.

If a save reaches the server but its answer is lost, the next save finds a conflict with the first one. The edits stay
on the screen.

## Firestore store

The store in `apps/web/src/firestore-api.ts` is for the version with login. It uses Firestore Lite, the small Firestore
library with no cache and no live updates. If there is no network, a call fails, and the user sees the reason.

The free plan has a daily limit for reads, so the store keeps the loaded traces in memory:

- The first call loads all traces that the person can see, their groups, and their order.
- `list` and `groups` load everything again after 5 minutes.
- `get` reads the one trace again after 30 seconds, so the user does not start to edit an old version.
- An unknown trace id and a rejected change also cause a load.
- A document is parsed again only if its version changed.

Each trace that the store gives has a version. The editor keeps the version that the user opened and gives it to the
save, which sends this version plus 1. Thus a later read of the trace cannot hide a conflict. The rules give the same
error for a version conflict, a missing role, and a deleted trace. After this error, the store loads the list again and
compares it to find the reason. A color change in a different tab also causes a conflict.

Changes of the order and the groups run in transactions, so two tabs do not lose the changes of each other. If both
tabs change the order, the last one wins.

## Backup file

The free plan of Firestore has no managed backups, so the app exports all traces to one JSON file. The code is in
`packages/core/src/backup.ts`, and both versions of the app use it.

- The file has a format name and a format version. An app that does not know the version rejects the file.
- Version 2 added the section colors. An app that does not know them would lose them, so the version changed. The app
  writes version 2 and reads versions 1 and 2. The sections of a version 1 file have no own color.
- The traces are in the custom order, so the file needs no positions.
- The lengths and areas are only for `make compare-backups`. Other code must calculate them again from the points.
- The file has no owner and no addresses.
- With Firestore, an export reads all data again, because the list in memory can be 5 minutes old. It costs one read for
  each trace and group.
- An export has all traces that the account can see. If sharing exists later, this includes the traces of other people.
  A person who imports such a file becomes the owner of a copy.

### Import

The code is in `packages/core/src/backup-import.ts` and `apps/web/src/firestore-import.ts`. The version without login
has no import, because its API has no route that sets dates.

- The file is not trusted. The app checks the full file before the first write, and ignores fields that it does not
  know. It calculates the lengths and areas from the points.
- A trace keeps the id of the file, so a second import finds it and skips it. If a trace of a different account has the
  id, the rules reject the write. The trace then gets an id that the app calculates from the account and the first id. A
  second import finds this id too.
- An import cannot replace a trace. It writes version 1, and the rules accept version 1 only for a new document.
- The groups come first, then the order and the groups of all new traces, then the traces. Each write is complete or has
  no effect. Thus an import that stops leaves no incomplete trace, and the next import adds the rest.
- If a different tab changes the order during the import, no trace is lost, but the new traces can have a different
  place in the order.
- A file has at most 5000 traces, 5000 groups, and 20 MB. A trace has at most 900,000 characters of points, the same
  limit as in the rules. The API accepts requests of up to 1 MiB, so it can hold a slightly larger trace. An
  import rejects such a trace.
- A name has at most 200 characters, and an emoji counts as two. The API counts it as one, so the app rejects a longer
  name before the first write.
- An import costs one write for each trace, one for each group, and one or two for the order. The free plan of Firestore
  has 20,000 writes each day.

# Development

How to test map-trace, run the emulators, and where the code lives. Back to the [README](../README.md).

## Test it

You need Node.js 22 or later on your computer to run the tests. First run `make install` to install packages and the
Playwright browser.

```sh
make test      # unit tests: geo math, trace rules, sections, totals, stored form, editor, formats, sort
make test-api  # API tests against PostGIS (starts the stack)
make e2e       # Playwright tests in Chromium (starts the stack)
make lint      # Biome and TypeScript checks
```

The security rule tests and the emulators need only Docker and `make`. See [Firestore rules and emulators](#firestore-rules-and-emulators).

The unit tests compare the math against fixed values from sources outside this code. Each value has a comment that names
its source: the GeographicLib documentation, the WGS84 definition, or a one-time PostGIS query.

The Playwright tests block the Esri tiles. They click by pixel on the map and read the numbers in the side panel,
so they pass offline. They delete the traces that they make. The location tests set a fixed position and a
fixed permission state, so they need no real GPS.

## Firestore rules and emulators

The security rules protect data in Firestore, a hosted document database. The web app does not use Firestore yet. An
emulator is a local copy of a Firebase service. The emulators use the project id `demo-map-trace`, which can never reach
real data.

```sh
make test-rules      # security rule tests, in a container with their own emulator
make emulators       # start the login and Firestore emulators
make emulators-down  # stop the emulators and keep their data
```

These targets need only Docker and `make` on your computer. The first run builds an image and needs a network
connection. Later runs work offline. If `package-lock.json` or `packages/firestore/Dockerfile` changes, run
`make build-dev`.

The emulators listen only on your computer: login on port 9099 and Firestore on port 8085. To use other ports, run
`make emulators AUTH_PORT=9100 FIRESTORE_PORT=8086`. To run the emulators of two worktrees at the same time, also set a
different `COMPOSE_PROJECT_NAME` for each one.

A normal stop saves the data in a Docker volume, and the next start loads it. A hard kill, such as `docker kill`, loses
the changes since the last start. The emulators start empty. The rule tests cannot change your saved data. To delete the
data of the emulators, run `docker compose -f compose.dev.yaml down -v`.

A client of these rules must do the following:

- Use the lowercase form of the login address in queries and in stored lists.
- Filter each trace query by `owner`, `managers`, `editors`, or `readers`. The rules reject a query for all traces.
- Sort traces in the browser. No index exists for a filter together with a sort.
- Write `order` and `groupOf` together, because the rules need both fields.

## Project layout

```
packages/core       save checks, sections, selection totals, trace colors, Firestore document form (shared)
packages/geo        geodesic math, closed-ring rule, divider rules, section faces, unit formats (shared)
packages/firestore  security rules, rule tests, and emulators
apps/api            Fastify API, SQL migrations, integration tests
apps/web            map UI, editor state, nginx configuration
db                  PostGIS database image
e2e                 Playwright tests
```

# Development

How to test map-trace and where the code lives. Back to the [README](../README.md).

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

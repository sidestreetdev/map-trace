# Development

How to test and change map-trace, and where the code lives. Back to the [README](../README.md).

You need only Docker with Docker Compose, and `make`. Node.js, Java, and the test browser are in containers.

## Test it

```sh
make test        # unit tests: geo math, trace rules, sections, totals, stored form, editor, formats, sort
make test-rules  # Firestore security rule tests, with their own emulator
make test-store  # tests of the Firestore store with the real rules, against a temporary emulator
make test-build  # production builds: a login, no fake accounts, a fixed project, and no build without the login variables
make e2e         # Playwright tests of the app in Chromium, against temporary emulators
make lint        # Biome and TypeScript checks
make fmt         # format the source files and fix lint issues
```

The first run builds the images and needs a network connection. Each later run builds again only what changed, so you
never build an image yourself. The tests never use the data of `make dev`.

After the first run, all targets work offline.

CI runs the same targets on new machines, so each CI job builds its images again. To make these builds shorter, CI first
sets Docker to its classic image store. Your computer does not need this change.

If a Playwright test fails, its screenshot and trace are in `test-results/`.

The unit tests compare the math against fixed values from sources outside this code. Each value has a comment that names
its source: the GeographicLib documentation, the WGS84 definition, or a one-time PostGIS query.

The Playwright tests block the Esri tiles. They click by pixel on the map and read the numbers in the side panel, so
they need no satellite images. The location tests set a fixed position and a fixed permission state, so they need no
real GPS.

### Parallel Playwright tests

`make e2e` runs several tests at the same time, with one set of emulators. Playwright starts a number of processes, the
workers, and each worker runs one test at a time. `workers` in `playwright.config.ts` sets the number.

- Each worker has its own Firestore project, for example `demo-map-trace-0`. Each test first deletes the data of that
  project only. A test fails if the app sends a Firestore request to a different project.
- Before its first test, each worker makes sure that the real security rules permit and deny requests in its project.
- All workers share the fake accounts, because the login emulator ignores the project of a browser request. Do not
  delete or change an account in a test, because this can end the login of a different worker.
- The Firestore emulator accepts a login token of a different project. The production service rejects such a token. The
  tests do not cover this check.

The tests set the project with a global variable of the page, `__LOCAL_PROJECT_ID__`. Only a build with the emulators
reads it. `make test-build` makes sure that a production build does not contain it.

## Run the development stack

```sh
make dev        # start the web app and the emulators; open http://127.0.0.1:8081
make dev-down   # stop them and keep the emulator data
make dev-clean  # stop them and delete the emulator data
```

If you save a source file of the web app, `packages/core`, or `packages/geo`, the page reloads. If you change a
dependency or a different file, run `make dev` again.

An emulator is a local copy of a Firebase service. `make dev` starts the emulators for login and for Firestore, a hosted
document database. They use the project id `demo-map-trace`, which can never reach real data.

### Fake accounts

The login screen has a button for each fake account. These buttons need no internet and no Google account.

| Button                                   | Address                  | Access  |
| ---------------------------------------- | ------------------------ | ------- |
| Local: Admin                             | `admin@example.com`      | `admin` |
| Local: User                              | `user@example.com`       | `user`  |
| Local: Person without access             | `visitor@example.com`    | None    |
| Local: Person with an unverified address | `unverified@example.com` | None    |

To try an access request, log in as the person without access and click "Request access". Then open a private window, log
in as the admin, and click "Access".

"Log in with Google" opens the login page of the emulator, where you can add other fake accounts. It needs the internet,
because Firebase loads a part of the popup code from Google.

`make dev` adds the access of these accounts if the emulator has no access data. It never changes saved data. To get the
first state back, run `make dev-clean`, and then `make dev`. This deletes all emulator data.

The accounts are in `apps/web/src/local-accounts.ts`. A production build does not contain them, and `make test-build`
makes sure of it.

### Data and ports

A normal stop saves the emulator data in a Docker volume, and the next start loads it. A hard kill, such as
`docker kill`, loses the changes since the last start.

All ports are on 127.0.0.1 only:

| Variable         | Default | Service            | The web app gets                                               |
| ---------------- | ------- | ------------------ | -------------------------------------------------------------- |
| `DEV_WEB_PORT`   | `8081`  | Web app            |                                                                |
| `AUTH_PORT`      | `9099`  | Login emulator     | `VITE_AUTH_EMULATOR_URL`                                       |
| `FIRESTORE_PORT` | `8085`  | Firestore emulator | `VITE_FIRESTORE_EMULATOR_HOST`, `VITE_FIRESTORE_EMULATOR_PORT` |

### Two worktrees at the same time

Give the second worktree its own `DEV_PROJECT` for every target, and its own ports for `make dev`:

```sh
export DEV_PROJECT=map-trace-dev-two
make test
make dev DEV_WEB_PORT=8091 AUTH_PORT=9199 FIRESTORE_PORT=8185
```

The default of `DEV_PROJECT` is `map-trace-dev`. The name `map-trace` is not allowed, because an old version of the app
used that Compose project, and its volume can still hold saved traces.

### Type hints in an editor

An editor needs the packages on your computer to show type hints. This is optional: install Node.js 24, and run
`npm install`. The containers do not use this `node_modules` folder.

## Compare two backups

```sh
make compare-backups OLD=~/Downloads/old.json NEW=~/Downloads/new.json
```

This compares two files that "Export all traces" made. It shows each difference in the names, points, dividers, sections,
colors, dates, groups, order, lengths, and areas. If there is a difference, the command fails.

- You can compare a file of format version 1 with a file of version 2. The old file has no section colors, so each
  section color in the new file is a difference.
- Points, dates, and colors must be equal. Lengths and areas can differ by 1 part in 1,000,000, because files of old
  versions of the app have numbers from PostGIS, and the browser calculates them in a different way.
- The command finds each trace by its id. If the id is not in the other file, it uses the creation date.

A backup has private data. Git and the images ignore files with the name `map-trace-backup*.json`.

## Build the static site

`make site` builds the web app as static files in `dist/`. `make test-site` opens these files in a browser, from a
server with no special rules. If one of the four variables is missing or empty, the build stops. The app cannot run
without them. If an emulator variable of `make dev` is set, the build also stops. The test expects these false values:

```sh
export VITE_FIREBASE_API_KEY=fake-api-key VITE_FIREBASE_AUTH_DOMAIN=login.example.com
export VITE_FIREBASE_PROJECT_ID=demo-map-trace VITE_FIREBASE_APP_ID=fake-app-id
make site
make test-site
```

## Publish to GitHub Pages

The workflow `.github/workflows/pages.yml` publishes each push to `main`. To publish again, start the workflow manually
on `main`. The workflow runs all CI checks first. If a check fails, it does not publish.

Before this workflow merges to `main`, a person with admin access to the repository must do these steps. If a step is
missing, the first run fails.

1. On the Pages page of the repository settings, select "GitHub Actions" as the source.
2. Add these repository secrets. The values come from the web app of the Firebase project:

| Secret                 | Variable of the build       |
| ---------------------- | --------------------------- |
| `FIREBASE_API_KEY`     | `VITE_FIREBASE_API_KEY`     |
| `FIREBASE_AUTH_DOMAIN` | `VITE_FIREBASE_AUTH_DOMAIN` |
| `FIREBASE_PROJECT_ID`  | `VITE_FIREBASE_PROJECT_ID`  |
| `FIREBASE_APP_ID`      | `VITE_FIREBASE_APP_ID`      |

The site must be at the root of a domain, because its files use paths from the root. You set the domain on the same
page.

[Design choices](design.md#github-pages) gives the reasons and the cache behavior.

## Firestore rules

A client of these rules must do the following:

- Use the lowercase form of the login address in queries and in stored lists.
- Filter each trace query by `owner`, `managers`, `editors`, or `readers`. The rules reject a query for all traces.
- Sort traces in the browser. No index exists for a filter together with a sort.
- Write `order` and `groupOf` together, because the rules need both fields.

## The Firestore store

`createFirestoreApi` in `apps/web/src/firestore-api.ts` gives the calls that the app makes to its store. The interface
`TraceApi` in `apps/web/src/api.ts` names them.

- `update` takes the version that the user opened. If a different tab, device, or person saved the trace after that,
  `update` fails with a `TraceConflictError`.
- `damagedTraces()` gives the traces that the list leaves out because their stored data is damaged. The owner can delete
  them with `remove`.
- Each `Error` has a message for the user.

[Design choices](design.md#firestore-store) says when the store reads from Firestore again.

## Project layout

```
packages/core       save checks, sections, selection totals, trace colors, Firestore document form (shared)
packages/geo        geodesic math, closed-ring rule, divider rules, section faces, unit formats (shared)
packages/firestore  security rules, rule tests, and emulators
apps/web            map UI, editor state, login, Firestore store
tools               image for tests, lint, format, and `make dev`
e2e                 Playwright tests of the app
e2e-site            Playwright tests of the static site
```

# API and configuration

The JSON API behind the web app, and the environment variables. Back to the [README](../README.md).

## Endpoints

| Method and path                             | Result                                                             |
| ------------------------------------------- | ------------------------------------------------------------------ |
| `GET /api/traces`                           | List of traces with their `sections`, without points               |
| `GET /api/traces/:id`                       | One trace with its `paths`, `dividers`, and `sections`             |
| `POST /api/traces`                          | Create from `{ "name": "...", "paths": [[[lng, lat], ...], ...] }` |
| `PUT /api/traces/:id`                       | Replace the name, paths, and dividers                              |
| `PATCH /api/traces/:id`                     | Change only `color` or `groupId`, or both, without the points      |
| `PATCH /api/traces/:id/sections/:sectionId` | Change the color of one section                                    |
| `PUT /api/traces/order`                     | Set the custom order, from `{ "ids": [...] }`                      |
| `DELETE /api/traces/:id`                    | Delete                                                             |
| `GET /api/groups`                           | List of groups in name order                                       |
| `POST /api/groups`                          | Create from `{ "name": "..." }`                                    |
| `PATCH /api/groups/:id`                     | Rename, from `{ "name": "..." }`                                   |
| `DELETE /api/groups/:id`                    | Delete the group. Its traces stay, with no group                   |
| `GET /api/health`                           | Health check                                                       |

Every trace has a `color` in the form `#rrggbb`. The API stores it in lowercase and rejects other forms with HTTP
400. `POST` and `PUT` take an optional `color`. If `POST` has no color, the API picks one. If `PUT` has no color, the
color does not change. `PATCH` does not change `updatedAt`, so a color change does not move the trace in the Last
modified order.

`POST` and `PUT` take an optional `dividers` list in the same form as `paths`. If it is missing, the trace has no
dividers. `distanceM` is the total fence: the paths plus the dividers. They also take an optional `sections` list of
`{ "id": "...", "name": "...", "anchor": [lng, lat] }`. Leave out `id` for a new section. If the list is there, the
API deletes the stored sections that it does not name, and it renames and moves the anchors of the others. If the
list is missing, the stored sections stay. A section id of another trace gives HTTP 422.

In `GET /api/traces`, each trace has `sections`: a list of `{ id, name, color, areaAcres, perimeterM }` in creation order.
`GET /api/traces/:id` adds `anchor` and `ring` (the closed ring of the section) to each section. A trace with no
dividers has `"dividers": []` and `"sections": []`.

The `color` of a section is `null` if the section uses the color of its trace. This is the value for each new section.
`PATCH /api/traces/:id/sections/:sectionId` takes `{ "color": "#rrggbb" }`, or `{ "color": null }` to remove the color.
It returns the trace in the form of the list. It sets `updatedAt`, because a section is a part of the trace. If the trace
or the section does not exist, or if the section is in a different trace, the API gives HTTP 404. `POST` and `PUT` take no
section colors. A `PUT` keeps the color of each section that stays.

Every trace has a `groupId`. If the trace is in no group, `groupId` is `null`. `PATCH` with `{ "groupId": null }`
takes the trace out of its group. `PATCH` with the id of a group that does not exist gives HTTP 404. A group name has 1 to
200 characters.

### Totals and custom order

The API computes the covered area and the covered fence length with PostGIS. `POST /api/traces/summary` takes
`{ "ids": [...] }` (1 to 1000 different UUIDs of traces or sections) and returns `count`, `distanceM`, `summedAcres`,
`coveredAcres`, and `coveredDistanceM`. For a section, `distanceM` adds its perimeter. Ids that match no trace and no
section are ignored. The line updates when you change the selection and when the list loads again after a save or a delete.

`PUT /api/traces/order` takes `{ "ids": [...] }` (1 to 10000 different UUIDs) and sets the custom order to that list.
The browser sends every trace id in the full display order, across all groups. Ids that match no trace are ignored. A
reorder does not change `updatedAt`.

## Configuration

All configuration comes from environment variables, so the images can run on any container host.

| Variable            | Service | Default                     |
| ------------------- | ------- | --------------------------- |
| `DATABASE_URL`      | api     | (required)                  |
| `PORT`              | api     | `3000`                      |
| `API_UPSTREAM`      | web     | `http://api:3000`           |
| `WEB_PORT`          | compose | `8080`                      |
| `DB_PORT`           | compose | `5433` (bound to 127.0.0.1) |
| `POSTGRES_PASSWORD` | compose | `maptrace`                  |

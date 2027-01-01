# map-trace user guide

How to draw, show, group, sort and divide traces. Back to the [README](../README.md).

## Log in

This section is only for the version with login.

1. Click "Log in with Google" and select your account. If the browser blocks the login window, allow pop-ups for the
   site.
2. If the app says that your account does not have access, [request access](#request-access).

To sign out, click "Sign out" above the list. This also signs you out in all other tabs of the browser. Those tabs lose
their unsaved changes. In the tab where you click, the app asks before it discards unsaved changes.

If you open a trace, and it is saved in a different tab or by a different person, your next save fails. Your changes
stay on the screen until you discard them.

If the stored data of a trace is damaged, a box above the list shows its name. The owner can delete it there.

## Request access

This section is only for the version with login.

1. Log in, and click "Request access". The screen then says that your request is waiting for an admin.
2. Come back later, and click "Check again" or reload the page. If an admin approved your request, the app opens.

The app sends no email, because that needs a server. If the request is urgent, tell an admin yourself. The app does not
tell you if an admin declines your request. The "Request access" button then shows again, and you can ask again.

If Google did not verify the address of your account, you cannot request access. The app uses only verified addresses,
because a person can type the address of someone else into a new account.

## Decide who has access

Only an admin sees this screen. Click "Access" next to your address above the list. The number in the link is the number
of open requests. The app reads it one time after the list shows, so reload the page to see new requests. The app sends
no email about a new request.

- To give a person access, click "Approve". The person gets the role `user`.
- To delete a request without access, click "Decline".
- To add a person who did not ask, type the address and click "Add". The app stores it in lowercase.
- To change a role, click "Make admin" or "Make user". An admin controls the access list, but does not see the traces of
  other people.
- To take the access away, click "Remove".

If you remove an account, the person cannot open their own traces. The traces stay in the database. If you add the same
address again, the person can open them again.

You cannot change your own entry, so one admin always remains. If a different admin already decided a request, the app
says so and loads the lists again. The screen shows the oldest 100 requests first. To see the next ones, click "Load
more requests".

## Draw and edit a trace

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

The app keeps the selection in `localStorage` (key `map-trace.selection`). In the version with login, the keys of the
selection, the open groups, and the open sections also contain your user id. Thus the selection stays when you open a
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
the order that the "Sort" menu picks (see [Sort the trace list](#sort-the-trace-list)).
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

## Back up your traces

Click "Export all traces" below the trace list. The browser downloads the file `map-trace-backup-<date>.json`. It has
all traces with their points, dividers, sections, colors, dates, groups, and custom order. Keep the file in a safe
place. The version with login has no other backup.

If the stored data of a trace is damaged, the file does not have this trace. The app then shows its name.

### Import a backup

Only the version with login has an import. Use it to restore a backup, or to
[move your traces](#move-your-traces-from-the-version-without-login).

1. Log in with the account that must get the traces.
2. Click "Import a backup" below the trace list, and select the file.
3. Read the number of traces and groups and the address of the account. Then click "Import".

The app checks the full file before it saves anything. If the file has a problem, the app shows it and adds nothing.
After the import, the app shows how many traces and groups it added and skipped.

- An import never changes or deletes a trace that you have. It skips each trace and group of the file that you already
  have, also if you changed it after the backup.
- A trace that you deleted after the backup comes back.
- The dates, colors, names, sections, groups, and custom order are the same as in the file. The app calculates the
  lengths and areas again.
- If the import stops, for example because of the network, import the same file again. This adds the rest.
- The imported traces belong to your account.

### Move your traces from the version without login

Do these steps on the computer that has the version without login.

1. Get the newest source code, and run `make up`. This keeps your traces and adds the export button.
2. Open the app, and click "Export all traces". Keep this file.
3. Open the version with login, log in, and [import the file](#import-a-backup).
4. Click "Export all traces" in the version with login.
5. Compare the two files with `make compare-backups`. The command shows "No differences" if the move is complete. If your
   account had other traces before, the command shows them as differences.

To compare two of these files, see [Compare two backups](development.md#compare-two-backups).

## Boundaries and place names

The map draws country and state or province borders, place names (countries, states, cities, towns), and roads with
road names on top of the imagery. Esri decides which names show at each zoom level, so names appear and disappear as you
zoom. Traces draw above this overlay, and the overlay does not take clicks.

Click the "Aa" button below the zoom buttons to turn the overlay off and on. It is on by default. The browser keeps your
choice in `localStorage` (key `map-trace.overlay`), so it survives a reload.

## Divide a trace into sections

The editor and the API check dividers against the [section rules](rules.md#section-rules).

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

A label can cover the place where you want to click. To hide all section labels on the map, click the tag button below
the "Aa" button. Click it again to show them. You can do this at any time, also while you draw a divider. The button
changes only the map: the names and areas stay in the panel. The labels show by default. The browser keeps your choice
in `localStorage` (key `map-trace.section-labels`), so it survives a reload.

To change a divider, you can do these things:

- Drag a divider point to move it. If you drop a divider end near the boundary or another divider, it snaps onto that
  line.
- Click a `+` handle on a divider to add a point.
- Right-click a divider point to delete it.
- Click a divider point and click "Delete divider" to delete the whole divider.

When you drag a ring corner, the divider ends on that corner move with it. A divider end shows one square handle on
the ring. A drag of that handle moves the divider end, not the ring. To move a ring corner that has a divider end on
it, first move the divider end to a different point.

### Section names

Each section stores an anchor, which is a point inside the section. After each save, the API computes the sections
again from the ring and the dividers. Each stored section gets the face that holds its anchor. Thus a section keeps
its name when you move a divider. The editor moves an anchor away from a divider that comes close to it.

A new section gets the name "Section N", with the lowest free number. If you delete a divider, two sections become
one. The older section keeps its name, and the API deletes the other one. Before such a save, the editor asks you to
agree, and it shows the names of the sections that the save deletes.

In the trace list, a trace with sections has an arrow. Click it to show the sections as rows under the trace. The
browser keeps the open traces in `localStorage` (key `map-trace.sections-open`). Each section row has a checkbox. A
selected section draws as its own polygon. The section names show on the map when the trace
or the section is selected, unless you hide the labels. "Select all" selects traces only. A section stays in its trace,
so the group of a section is the group of its trace.

### Section colors

A section has the color of its trace until you give it its own color. If you change the color of the trace, each section
without its own color changes too.

1. In the trace list, click the arrow of the trace to show its sections.
2. Click the color dot of a section and pick a color. The app saves the color when the picker closes.
3. To use the color of the trace again, click the "↺" button in the row of the section.

The map shows the section colors when you select the section, when you select only its trace, and in the editor. If two
sections with different colors share a fence, the fence shows both colors side by side. Each color is on the side of its
section.

A section keeps its color when you rename it, move its points, or save the trace. If two sections become one, the section
that stays keeps its color. A new section has no color of its own. A change of a section color also changes the "Last
modified" date of the trace.

# Rules for rings and sections

The rules that the editor and the API share. Back to the [README](../README.md).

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

## Section rules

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

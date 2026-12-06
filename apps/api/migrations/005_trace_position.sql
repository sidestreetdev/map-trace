-- Custom list order. Existing traces keep the order the list showed before (newest edit first).
ALTER TABLE traces ADD COLUMN position integer;

UPDATE traces t
SET position = o.n
FROM (SELECT id, row_number() OVER (ORDER BY updated_at DESC, id) - 1 AS n FROM traces) o
WHERE t.id = o.id;

-- A reorder writes 0..n-1, so a descending sequence always puts a new trace above every other one.
-- A sequence has no race between two inserts, unlike min(position) - 1.
CREATE SEQUENCE trace_position_seq INCREMENT -1 START -1 MAXVALUE -1;

ALTER TABLE traces
  ALTER COLUMN position SET DEFAULT nextval('trace_position_seq'),
  ALTER COLUMN position SET NOT NULL;

ALTER SEQUENCE trace_position_seq OWNED BY traces.position;

CREATE INDEX traces_position_idx ON traces (position);

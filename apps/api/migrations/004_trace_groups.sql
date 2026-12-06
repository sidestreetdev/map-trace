-- A column on traces, not a join table, so a trace is in at most one group.
-- ON DELETE SET NULL keeps the traces of a deleted group; they return to the ungrouped list.
CREATE TABLE trace_groups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE traces ADD COLUMN group_id uuid REFERENCES trace_groups (id) ON DELETE SET NULL;

CREATE INDEX traces_group_id_idx ON traces (group_id);

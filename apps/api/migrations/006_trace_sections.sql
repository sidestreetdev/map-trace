-- Dividers are open paths inside the ring of a closed trace. NULL means the trace has no dividers. Old traces keep
-- NULL, so they stay as they are.
ALTER TABLE traces
  ADD COLUMN dividers geometry(MultiLineString, 4326),
  ADD CONSTRAINT dividers_only_when_closed CHECK (dividers IS NULL OR is_closed);

-- The API writes these rows again on every save of the trace, from the faces that PostGIS computes. The anchor is a
-- point inside the face; it keeps the name of a section when the dividers move.
CREATE TABLE trace_sections (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trace_id     uuid NOT NULL REFERENCES traces (id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  anchor       geometry(Point, 4326) NOT NULL,
  geom         geometry(Polygon, 4326) NOT NULL,
  area_acres   double precision NOT NULL,
  perimeter_m  double precision NOT NULL,
  -- Creation order. When one face holds two anchors, the section with the lower seq keeps the face.
  seq          bigserial NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX trace_sections_trace_id_idx ON trace_sections (trace_id, seq);

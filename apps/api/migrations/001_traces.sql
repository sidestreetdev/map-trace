CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE traces (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  -- Every path as drawn. A closed ring stays a closed LineString here; the
  -- API derives is_closed from the points, not from the geometry type.
  geom        geometry(MultiLineString, 4326) NOT NULL,
  is_closed   boolean NOT NULL,
  distance_m  double precision NOT NULL,
  area_acres  double precision,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT area_only_when_closed CHECK ((area_acres IS NOT NULL) = is_closed)
);

CREATE INDEX traces_updated_at_idx ON traces (updated_at DESC);

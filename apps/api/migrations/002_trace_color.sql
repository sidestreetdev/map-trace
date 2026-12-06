-- Existing traces get palette colors in creation order, so they differ while the palette lasts.
-- Keep this list the same as PALETTE in src/color.ts.
ALTER TABLE traces ADD COLUMN color text;

WITH palette AS (
  SELECT ARRAY['#facc15', '#22d3ee', '#e879f9', '#fb923c', '#a3e635',
               '#f472b6', '#38bdf8', '#a78bfa', '#2dd4bf', '#f87171'] AS colors
), ordered AS (
  SELECT id, row_number() OVER (ORDER BY created_at, id) - 1 AS n FROM traces
)
UPDATE traces t
SET color = p.colors[(o.n % array_length(p.colors, 1)) + 1]
FROM ordered o, palette p
WHERE t.id = o.id;

ALTER TABLE traces
  ALTER COLUMN color SET NOT NULL,
  ADD CONSTRAINT color_is_hex CHECK (color ~ '^#[0-9a-f]{6}$');

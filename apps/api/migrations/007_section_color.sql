-- NULL means that the section uses the color of its trace. Existing sections keep NULL, so they look the same as before.
ALTER TABLE trace_sections
  ADD COLUMN color text,
  ADD CONSTRAINT section_color_is_hex CHECK (color ~ '^#[0-9a-f]{6}$');

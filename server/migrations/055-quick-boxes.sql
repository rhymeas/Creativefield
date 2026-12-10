-- Quick-access boxes on the canvas (user 2026-12-09: "boxes the user makes, as many as they like, a quick access
-- library"): a box is an element of kind 'box' that holds any pictures and clips of the workspace. Its contents keep
-- the order they were put in (added_at).
ALTER TABLE elements DROP CONSTRAINT IF EXISTS elements_kind_check;
ALTER TABLE elements ADD CONSTRAINT elements_kind_check CHECK(kind IN ('character','product','environment','voice','style','material','box'));
ALTER TABLE element_assets ADD COLUMN IF NOT EXISTS added_at timestamptz NOT NULL DEFAULT now();

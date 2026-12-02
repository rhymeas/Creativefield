-- A material library (user brief 2026-12-01): a saved material is an element of kind 'material', one picture with a
-- name, dragged onto a part on the canvas or in FotoField (a material drop).
ALTER TABLE elements DROP CONSTRAINT IF EXISTS elements_kind_check;
ALTER TABLE elements ADD CONSTRAINT elements_kind_check CHECK(kind IN ('character','product','environment','voice','style','material'));

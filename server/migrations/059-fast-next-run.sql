-- Opt-in (user 2026-12-17): the next picture may start while the face search of the last one runs. Off by default:
-- the search loads SAM 3 on another ComfyUI and shares the graphics card with the next run while it does.
ALTER TABLE users ADD COLUMN IF NOT EXISTS fast_next_run boolean NOT NULL DEFAULT false;

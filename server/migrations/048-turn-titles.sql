-- A short title for a chat or board turn (user direction 2026-12-04): written by the workspace's text model from the
-- words asked (server/turn-titles.ts), so the turn is headed by a few words instead of its whole prompt. NULL: not
-- written yet; '': the text model could not name it (the screen falls back to a short cut of the prompt).
ALTER TABLE runs ADD COLUMN IF NOT EXISTS turn_title text CHECK (turn_title IS NULL OR length(turn_title)<=80);

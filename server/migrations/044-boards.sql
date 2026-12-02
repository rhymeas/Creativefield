-- Canvas mode boards: a board is a thread with kind='board' plus one JSON document.
-- Runs made from a board are filed under it through runs.thread_id, exactly like chat runs.
ALTER TABLE threads ADD COLUMN kind text NOT NULL DEFAULT 'chat' CHECK(kind IN ('chat','board'));
ALTER TABLE threads ADD COLUMN board jsonb;
ALTER TABLE threads ADD COLUMN board_revision integer NOT NULL DEFAULT 0 CHECK(board_revision >= 0);
CREATE INDEX threads_workspace_kind_updated ON threads(workspace_id,kind,updated_at DESC);
ALTER TABLE users DROP CONSTRAINT users_workspace_mode_check;
ALTER TABLE users ADD CONSTRAINT users_workspace_mode_check CHECK(workspace_mode IN ('studio','simple','canvas'));

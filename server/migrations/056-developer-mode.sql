-- Developer Mode (,): technical parts (node graph, workers, provider keys) show only when it is
-- on. New people start without it; everyone who already has an account keeps what they see today.
ALTER TABLE users ADD COLUMN IF NOT EXISTS developer_mode boolean NOT NULL DEFAULT false;
UPDATE users SET developer_mode = true;

-- Identity stays on users.id when an anonymous workspace becomes a hosted account.
ALTER TABLE users ADD COLUMN display_name text NOT NULL DEFAULT '' CHECK (char_length(display_name)<=60),
  ADD COLUMN profile_photo text,
  ADD COLUMN linked_at timestamptz,
  ADD COLUMN deletion_requested_at timestamptz;
UPDATE users SET linked_at = created_at WHERE supabase_id IS NOT NULL;
CREATE INDEX sessions_by_user ON sessions(user_id,expires_at);

CREATE TABLE account_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('linked','signed_in','recovered','profile_updated','sessions_revoked','deletion_requested','deletion_cancelled','exported','usage_enabled','usage_disabled')),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX account_history_by_user ON account_history(user_id,id DESC);

-- Accounts on the app's own database, without a paid sign-in service. One users table for every kind of
-- account: a row is an account once linked_at is set, whichever way it signs in.
ALTER TABLE users
  -- Set when the person chose a password here. Guests and provider sign-ins have none and can never use one.
  ADD COLUMN password_set_at timestamptz,
  -- SHA-256 of the recovery code (about 122 random bits), shown once.
  ADD COLUMN recovery_hash text,
  -- NULL: the address is only what somebody typed. It is a sign-in name then, never proof of who they are.
  ADD COLUMN email_verified_at timestamptz,
  -- The address to show when the unique sign-in name could not be used for it (see oauth-direct.ts).
  ADD COLUMN contact_email text;
UPDATE users SET linked_at=now() WHERE supabase_id IS NOT NULL AND linked_at IS NULL;
-- Supabase only hands over confirmed addresses.
UPDATE users SET email_verified_at=linked_at WHERE supabase_id IS NOT NULL;
CREATE INDEX account_dates ON users(linked_at) WHERE linked_at IS NOT NULL;

-- Direct Google and GitHub sign-in: the provider's own stable id, never the address, says who it is.
CREATE TABLE user_identities (
  provider text NOT NULL CHECK (provider IN ('google','github')),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 255),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider,subject)
);
CREATE INDEX user_identities_by_user ON user_identities(user_id);

ALTER TABLE account_history DROP CONSTRAINT account_history_action_check;
ALTER TABLE account_history ADD CONSTRAINT account_history_action_check CHECK (action IN
  ('linked','signed_in','recovered','profile_updated','sessions_revoked','deletion_requested','deletion_cancelled','exported','usage_enabled','usage_disabled','password_changed','recovery_code_made'));

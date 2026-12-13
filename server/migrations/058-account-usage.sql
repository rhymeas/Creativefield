ALTER TABLE users ADD COLUMN usage_since timestamptz;
-- One daily presence per area. There is no event log, raw route, session or billing amount.
CREATE TABLE account_usage (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
  area text NOT NULL CHECK(area IN ('studio','video','image','audio','3d','canvas','library','projects','chat','other')),
  PRIMARY KEY (user_id,day,area)
);
CREATE INDEX account_usage_day ON account_usage(day);
CREATE INDEX linked_account_dates ON users(linked_at) WHERE supabase_id IS NOT NULL;

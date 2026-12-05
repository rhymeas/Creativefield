-- Worker supervisors report in from the worker's computer (server/worker-heartbeat.ts).
ALTER TABLE workers ADD COLUMN IF NOT EXISTS heartbeat_hash text;
ALTER TABLE workers ADD COLUMN IF NOT EXISTS heartbeat jsonb;
ALTER TABLE workers ADD COLUMN IF NOT EXISTS heartbeat_at timestamptz;

-- Renders on the graphics card the operator rents (, shared-gpu.ts). One row per run, never two: the run id is
-- the key, so a run cannot be sent or paid for twice. No foreign keys: today's spending must survive a deleted account or run.
CREATE TABLE gpu_jobs (
  run_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  state text NOT NULL CHECK(state IN ('refused','submitting','queued','running','succeeded','failed','canceled')),
  remote_id text,
  reserved_usd numeric(12,6) NOT NULL DEFAULT 0 CHECK(reserved_usd>=0),
  cost_usd numeric(12,6) CHECK(cost_usd>=0),
  error text,
  day date NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gpu_jobs_day ON gpu_jobs(day,user_id);
-- A private worker still belongs to one workspace only. The bridge to the operator's rented card is the one exception: it
-- decides per run, from the database, who may use it.
DROP INDEX IF EXISTS workers_private_origin_key;
CREATE UNIQUE INDEX workers_private_origin_key ON workers(origin) WHERE kind <> 'cloud' AND origin <> 'http://127.0.0.2:28790';

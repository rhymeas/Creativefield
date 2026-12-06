-- The run estimate (run-estimate.ts) reads when each run actually finished from its 'succeeded' event, not from
-- runs.updated_at, which later edits move (a 1-minute run read as 22 h 51 min, 2026-12-05).
CREATE INDEX IF NOT EXISTS run_events_run_state ON run_events(run_id, state, created_at);

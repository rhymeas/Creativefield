-- The worker breaker (server/worker-breaker.ts) reads a worker's last finished runs on every execution tick.
CREATE INDEX IF NOT EXISTS runs_worker_recent ON runs(workspace_id, worker_id, updated_at DESC);

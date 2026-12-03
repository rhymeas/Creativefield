-- What a run used on its computer (LATER-2988, user 2026-12-02: an opt-in performance view, so people can tell whether
-- a workflow runs on their machine). Sampled from the worker's /system_stats while the run was running: the graphics
-- card's memory in use at its peak (the whole card, other programs included), the worker process's own reserved GPU
-- memory at its peak, and system RAM in use at its peak. One row per measured run; nothing for runs on Comfy Cloud.
CREATE TABLE IF NOT EXISTS run_usage (
  workspace_id uuid NOT NULL,
  run_id uuid NOT NULL,
  worker_id uuid NOT NULL,
  gpu text NOT NULL DEFAULT '',
  vram_total bigint,
  vram_peak bigint,
  process_vram_peak bigint,
  ram_total bigint,
  ram_peak bigint,
  samples integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, run_id),
  FOREIGN KEY (workspace_id, run_id) REFERENCES runs(workspace_id, id) ON DELETE CASCADE
);

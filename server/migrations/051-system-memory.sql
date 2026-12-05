-- Restart warning (server/windows-leak.ts, user 2026-12-04): what Windows holds for itself (committed memory minus all
-- programs' own), sampled every 10 minutes since this boot. The fitted line gives the leak rate; older boots are deleted.
CREATE TABLE IF NOT EXISTS system_memory_samples (
  boot_at timestamptz NOT NULL,
  uptime_s double precision NOT NULL,
  held bigint NOT NULL,
  committed bigint NOT NULL,
  limit_bytes bigint NOT NULL,
  ram bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (boot_at, uptime_s)
);

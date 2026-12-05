-- Crawl detection (user 2026-12-04, server/run-pace.ts): each measured run's seconds per progress step per node and the
-- work its settings asked for ({"work": megapixel-frames, "nodes": {"<node>": {"s": median seconds, "n": steps}}}).
-- The median over a workflow's last successful runs on a worker is the pace a running job of it is held against.
ALTER TABLE run_usage ADD COLUMN IF NOT EXISTS pace jsonb;

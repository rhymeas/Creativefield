-- How much RAM a run took while it ran on its computer, in bytes, and whether its models had to be loaded first (cold)
-- or were still loaded from the run before (server/commit-need.ts). A workflow's learned need comes from its runs with
-- the same cold/warm state on a computer with the same total RAM. Null for remote workers and older runs.
ALTER TABLE run_usage ADD COLUMN IF NOT EXISTS ram_growth bigint;
ALTER TABLE run_usage ADD COLUMN IF NOT EXISTS cold boolean;

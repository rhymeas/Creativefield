-- How much a run grew Windows' commit charge (RAM + page file reserved by programs) on its computer while it ran, in
-- bytes (, server/commit-need.ts). A cold model load shows as the growth; a run whose models were already loaded
-- shows about 0. The median of a workflow's recent cold loads is the memory a run of it waits for before it starts.
-- Null off Windows, for remote workers and for runs measured before this column.
ALTER TABLE run_usage ADD COLUMN IF NOT EXISTS commit_growth bigint;

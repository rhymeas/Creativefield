-- Daily totals without people: a day, an event from a fixed list, a short detail and a number. No account, address or browser.
CREATE TABLE usage_daily (
  day date NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date),
  source text NOT NULL CHECK(source IN ('web','desktop')),
  event text NOT NULL CHECK(length(event)<=32),
  detail text NOT NULL DEFAULT '' CHECK(length(detail)<=48),
  count bigint NOT NULL CHECK(count>0),
  PRIMARY KEY(day,source,event,detail)
);
-- Each run is counted once at its start and once at its end. Runs from before this version stay out of the totals.
ALTER TABLE runs ADD COLUMN counted_start boolean NOT NULL DEFAULT true, ADD COLUMN counted_end boolean NOT NULL DEFAULT true;
ALTER TABLE runs ALTER COLUMN counted_start SET DEFAULT false, ALTER COLUMN counted_end SET DEFAULT false;
CREATE INDEX runs_uncounted ON runs(id) WHERE NOT counted_end;
-- "Help improve CreativeField" on an installed app: off until the person switches it on.
ALTER TABLE users ADD COLUMN help_improve boolean NOT NULL DEFAULT false;

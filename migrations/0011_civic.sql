-- Anne Arundel County government for the Local tab: upcoming public meetings and bills before the County Council
-- (see ingest/civic.py), refreshed with the local events every 3 hours.
CREATE TABLE IF NOT EXISTS civic_items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,          -- 'meeting' or 'bill'
  title TEXT NOT NULL,
  url TEXT,
  at INTEGER,                  -- meeting start, or the bill's public hearing
  all_day INTEGER NOT NULL DEFAULT 0,
  status TEXT,
  detail TEXT,
  fetched_at INTEGER
);
CREATE INDEX IF NOT EXISTS civic_items_kind ON civic_items (kind, at);

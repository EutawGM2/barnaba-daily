-- Upcoming local events (Front Page "Around Town" and the Local tab), refreshed by the news job every 3 hours.
CREATE TABLE IF NOT EXISTS local_events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  url TEXT,
  start_at INTEGER NOT NULL,
  end_at INTEGER,
  all_day INTEGER NOT NULL DEFAULT 0,
  venue TEXT,
  town TEXT,
  source TEXT,
  near INTEGER NOT NULL DEFAULT 0,
  fetched_at INTEGER
);
CREATE INDEX IF NOT EXISTS local_events_start ON local_events (start_at);

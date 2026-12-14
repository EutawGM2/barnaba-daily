-- Phase 3: learning from taps.
-- Topic tags per story (comma-separated, from the fixed list in ingest/tags.py).
ALTER TABLE stories ADD COLUMN tags TEXT;

-- Every open, save, share and mute.
CREATE TABLE IF NOT EXISTS events (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  story_id  TEXT,
  kind      TEXT NOT NULL,      -- open | save | share
  outlet    TEXT,
  tags      TEXT,
  at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_at ON events(at);

-- Interest scores per topic and per outlet. A score fades by half every 15 days (applied when read and when updated).
CREATE TABLE IF NOT EXISTS scores (
  kind       TEXT NOT NULL,     -- tag | outlet
  key        TEXT NOT NULL,
  score      REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (kind, key)
);

-- Muted outlets are hidden; muted topics are pushed far down.
CREATE TABLE IF NOT EXISTS mutes (
  kind  TEXT NOT NULL,          -- outlet | tag
  key   TEXT NOT NULL,
  at    INTEGER NOT NULL,
  PRIMARY KEY (kind, key)
);

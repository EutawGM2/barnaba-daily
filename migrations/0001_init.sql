-- Phase 1 tables. Later phases add tags, events, push subscriptions.
CREATE TABLE IF NOT EXISTS stories (
  id           TEXT PRIMARY KEY,          -- hash of the story URL
  url          TEXT NOT NULL,
  title        TEXT NOT NULL,
  title_key    TEXT NOT NULL,             -- normalized title, for dedupe across outlets
  summary      TEXT,
  source       TEXT,                      -- outlet name, e.g. "NPR"
  source_domain TEXT,
  image        TEXT,
  tab          TEXT NOT NULL,             -- world | trade | sports | markets
  section      TEXT,                      -- e.g. "openings"
  reason       TEXT,                      -- "Why am I seeing this?" line
  is_top       INTEGER NOT NULL DEFAULT 0,
  published_at INTEGER NOT NULL,          -- unix seconds
  fetched_at   INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_stories_title_key ON stories(title_key);
CREATE INDEX IF NOT EXISTS idx_stories_tab_pub ON stories(tab, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_stories_pub ON stories(published_at DESC);

CREATE TABLE IF NOT EXISTS saves (
  story_id  TEXT PRIMARY KEY,
  url       TEXT NOT NULL,
  title     TEXT NOT NULL,
  summary   TEXT,
  source    TEXT,
  image     TEXT,
  tab       TEXT,
  published_at INTEGER,
  saved_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS watchlists (
  kind  TEXT NOT NULL,   -- nfl | mlb | holding | us_index | intl_index | supplier | distributor
  value TEXT NOT NULL,
  PRIMARY KEY (kind, value)
);

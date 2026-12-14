-- Phase 4: live lines, push alerts.
-- One row per game we watch: the opening line, the last line seen, and what we've already alerted on.
CREATE TABLE IF NOT EXISTS lines (
  game_id     TEXT PRIMARY KEY,    -- league:espn event id
  league      TEXT NOT NULL,
  name        TEXT,                -- "BAL @ PIT"
  home        TEXT, away TEXT,     -- full team names
  start_at    INTEGER,
  open_spread REAL, open_total REAL,   -- home team's spread; game total
  spread      REAL, total REAL,        -- latest seen
  alert_spread REAL, alert_total REAL, -- line at the last alert (or the opener)
  sides       TEXT,                -- NFL key numbers: which side of 3 and 7 the spread was on
  updated_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_lines_start ON lines(start_at);

-- Phones that turned on alerts.
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint   TEXT PRIMARY KEY,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Every alert sent (shown in the app as "Line moves").
CREATE TABLE IF NOT EXISTS alerts (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT,
  title   TEXT NOT NULL,
  body    TEXT NOT NULL,
  at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alerts_at ON alerts(at);

-- The Trade's Events page: upcoming beer, RTD, spirits, wine and food festivals in MD, DC and DE that could be worth
-- sponsoring. Found once a day by ingest/festivals.py; status and notes are Chris's own and the job never overwrites them.
CREATE TABLE IF NOT EXISTS festivals (
  id TEXT PRIMARY KEY,           -- from the festival's name and year, so the same festival found twice is one row
  name TEXT NOT NULL,
  kinds TEXT,                    -- comma list: beer, rtd, spirits, wine, food
  start_date TEXT NOT NULL,      -- YYYY-MM-DD (the 1st of the month when only the month is known)
  end_date TEXT,                 -- YYYY-MM-DD, or NULL for a one-day festival
  approx INTEGER NOT NULL DEFAULT 0, -- 1 = only the month is known
  venue TEXT,
  town TEXT,
  state TEXT,                    -- MD, DC or DE
  organizer TEXT,
  sponsors INTEGER NOT NULL DEFAULT 0, -- 1 = the listing mentions sponsors, sponsorships or vendors wanted
  summary TEXT,                  -- one sentence on the festival and why it could fit
  url TEXT,                      -- the listing or story it was found in
  source TEXT,
  first_seen INTEGER,
  fetched_at INTEGER,
  status TEXT NOT NULL DEFAULT '', -- '', looking, contacted, sponsoring, pass (set in the app)
  notes TEXT
);
CREATE INDEX IF NOT EXISTS festivals_start ON festivals (start_date);

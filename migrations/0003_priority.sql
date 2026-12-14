-- Priority sources (AP News, FanGraphs, PFF, Subvertadown) are placed first.
ALTER TABLE stories ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_stories_priority ON stories(priority, published_at DESC);

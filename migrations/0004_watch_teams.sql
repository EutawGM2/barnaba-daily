-- Stories about a watchlist team (Ravens, Orioles, USMNT) are marked so they can lead the paper.
ALTER TABLE stories ADD COLUMN watch TEXT;
CREATE INDEX IF NOT EXISTS idx_stories_watch ON stories(watch, published_at DESC);
INSERT OR IGNORE INTO watchlists (kind, value) VALUES ('soccer', 'USMNT');
-- Mark stories already collected.
UPDATE stories SET watch = 'Baltimore Ravens' WHERE watch IS NULL AND (title LIKE '%Ravens%' OR summary LIKE '%Ravens%');
UPDATE stories SET watch = 'Baltimore Orioles' WHERE watch IS NULL AND (title LIKE '%Orioles%' OR summary LIKE '%Orioles%');
UPDATE stories SET watch = 'USMNT' WHERE watch IS NULL AND (title LIKE '%USMNT%' OR title LIKE '%men''s national team%');

-- Phase 5: a plain-text copy of each saved story, for reading offline.
-- JSON: {"status": "ok" | "paywalled" | "unavailable", "paragraphs": [...], "fetched_at": ...}
ALTER TABLE saves ADD COLUMN reader TEXT;

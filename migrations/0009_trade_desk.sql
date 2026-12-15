-- The Trade dashboard: what the AI makes of each trade story.
--   desk:   comma list of dashboard sections (competitors, market, consumer, products, opportunity, risk, sales); '' = none
--   impact: 1 to 5, how much it matters to a Mid-Atlantic beer and beverage-alcohol distributor
--   point:  one sentence on why it matters (the sales-meeting talking point)
--   opp:    for supplier opportunities, JSON {type, brand, scores: {factor: 1-5 or null}, note}
ALTER TABLE stories ADD COLUMN desk TEXT;
ALTER TABLE stories ADD COLUMN impact INTEGER;
ALTER TABLE stories ADD COLUMN point TEXT;
ALTER TABLE stories ADD COLUMN opp TEXT;

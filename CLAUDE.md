# Barnaba Daily — build brief

A personal, newspaper-style news app for Chris Barnaba. It's an iPhone home-screen web app (PWA), hosted free on Cloudflare, with jobs scheduled through GitHub Actions. This file holds everything decided during the planning interview. The full blueprint, with its architecture diagram, is at https://claude.ai/artifact/5Vnnm29Dpje2ExFLZSQjQ3.

## Working with Chris

- Chris has no coding background. Explain each step in plain words, one at a time. He'll reply "done" when a step is finished.
- Anything he has to do by hand (dashboard clicks, adding a secret) gets exact click-by-click steps.
- Never ask him to paste an API key into chat. Keys go into GitHub repository secrets only.
- Build everything, deploy included, so it runs from GitHub Actions. He shouldn't need a terminal.
- Keep the whole app on free tiers. Flag anything that would cost money before building it.

## Setup already done

- Cloudflare account. Cron triggers: 1 of 5 already used by another project, so Barnaba Daily may use 1.
- GitHub repo `EutawGM2/barnaba-daily` (public, so Actions minutes are free).
- GitHub Actions secrets: `GEMINI_API_KEY`, `FINNHUB_API_KEY`, `ODDS_API_KEY`, `CLOUDFLARE_API_TOKEN` (Account: D1 Edit, Workers KV Storage Edit, Workers Scripts Edit), `CLOUDFLARE_ACCOUNT_ID`.
- iPhone is on iOS 16.4 or later, so web push works for home-screen apps.
- If a deploy fails for lack of a token permission, give Chris click-steps to add it to the "Barnaba Daily" token. Don't widen permissions silently.
- Not done yet: VAPID keys for web push. Generate them in Phase 4 and have Chris add `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` as secrets.

## Product decisions

| Area | Decision |
| --- | --- |
| Topics | US & world headlines; beer & bev-alc trade; sports & betting; markets & investing; new non-chain bar/restaurant openings in MD, DC, DE |
| Tabs | Front Page, Nation & World, The Trade (includes a New Openings section), Sports Desk, Markets; plus Saved and Settings |
| Reading modes | Headline feed, daily AI briefing, topic tabs |
| Briefing | Ready by 6:00 AM America/New_York every day (written at about 5:30) |
| AI engine | `AI_ENGINE=gemini` (free tier, Flash-class model) now; `claude` later with no other changes. Adapter interface. If AI fails, fall back to a plain top-headlines list |
| Ranking | Learns from taps: open < save/share; mute = strong negative; per-tag and per-outlet scores that decay over about 30 days; about 10% of slots are top stories regardless of score; "Why am I seeing this?" line on each card; reset in Settings |
| Push alerts | Line moves only: spread moves 1.5+ points or total moves 2+ points from the opener; NFL spread crosses 3 or 7. Checked every 15 min on game days. Injury alerts OFF for now (injury news still shows in the feed) |
| Live data | Free only: ESPN public scoreboard (scores, lines), The Odds API free plan (500 credits/month, confirms moves only, budget about 15 credits/day), Finnhub free (quotes, company news), Yahoo Finance public quotes (index levels) |
| Extras | Save for later, share via the iOS share sheet (Web Share API), offline reading of saved stories |
| Look | Newspaper style: "Barnaba Daily" masthead, date and "6:00 AM Edition"; serif headlines (Playfair Display or similar), serif body text, small-caps section labels; lead story with photo, two-column secondary stories, thin rules; newsprint off-white with near-black ink and one accent color; dark mode; box-score strip for live data; full screen, swipe between tabs, pull to refresh |
| Sources | Block foxnews.com everywhere, including inside Google News results. Fox Business and Fox Sports are allowed. Any outlet can be muted in-app |
| Subscriptions | None now. Later: a Cloudflare Email Routing address takes in paid newsletters; list headlines and link out, never scrape paywalled text |

## Sources (test every feed URL during the build; swap out any that fail)

- **Nation & World:** NPR, BBC News, PBS NewsHour, CBS News, ABC News, Axios; Google News top-stories, US and world RSS.
- **The Trade:** Brewbound (https://www.brewbound.com/feeds/PressReleasesRss), BevNET, Good Beer Hunting (http://goodbeerhunting.com/blog?format=rss), Craft Brewing Business, Brewers Association. Google News keyword RSS for craft beer distribution, RTD cocktails, N/A beer, TTB, MD/DC/DE alcohol regulation, and every watchlist name.
- **New Openings:** new and transferred liquor license notices (Maryland county liquor boards, DC ABCA, Delaware OABCC), plus Google News feeds for openings around Baltimore, Annapolis, DC and Wilmington. AI filters out chains; list venue, location and licensee.
- **Sports Desk:** ESPN feeds for NFL, college football, college basketball and MLB; CBS Sports; Google News team feeds.
- **Markets:** CNBC, MarketWatch, Yahoo Finance, Federal Reserve press releases; Finnhub company news.

## Watchlists (seed values; editable in Settings and stored in D1)

- NFL: Baltimore Ravens. MLB: Baltimore Orioles.
- Holdings: VOO, VXUS, VTI.
- US indexes: S&P 500, Dow Jones, Nasdaq Composite, NYSE Composite.
- International indexes: FTSE 100, DAX, Nikkei 225, Hang Seng.
- Suppliers and brands: Owl's Brew, Social Hour Cocktails, Oxbow, Twelve Percent, Calvert Beer, Soul Mega, Good Time N/A, Fat Orange Cat, Notch, Hudson North, Zolo.
- Competing distributors: Otherside Beverage, Premium Distributors (Reyes), Chesapeake Beverage, Bond Distributing.

## Briefing layout

1. Top line: the three most important stories, one sentence each
2. Nation & World: 4–5 items
3. The Trade: industry moves, watchlist suppliers, brands and distributors, new openings
4. Sports Desk: last night's results, injury news, notable line moves for today's games
5. Markets: futures and overnight moves, holdings news

Every item links to its source story. The AI writes only from the stories it's given.

## Architecture

- **Cloudflare Worker** (one Worker, Static Assets for the PWA): serves the app and a small JSON API (feed by tab, briefing, saved, settings and watchlists, tap/event logging, push subscribe). Keep handlers light, because the free plan allows 10 ms of CPU per invocation.
- **Cloudflare D1:** stories, tags, events, saves, watchlists, settings, push subscriptions. **KV:** briefing cache and latest lines. KV free tier allows 1,000 writes/day.
- **GitHub Actions (Python):** `ingest` every 30 min (fetch feeds, dedupe, Fox News filter, batch-tag about 20 stories per Gemini call, write to D1 via the Cloudflare API); `briefing` (cron is UTC, so schedule both 09:30 and 10:30 UTC and have the script run only when New York time is 5:xx AM and today's briefing isn't written yet); `openings` daily; `deploy` on push to main (wrangler, using the repo secrets).
- **Worker cron (1 trigger), every 15 min:** compare ESPN lines with the opener, confirm big moves with The Odds API, then send web push (VAPID).
- **Service worker:** caches the app shell, the latest headlines and saved stories (reader text pulled at save time) for offline use.

## Build phases (each ends with something usable on the iPhone)

1. **Front page and feeds:** start with a single Front Page mock-up for Chris to sign off. Then the app shell, five tabs, all feeds with the Fox filter, save and share, installed on the home screen. Done when feeds load on the iPhone and the look is approved.
2. **The 6 AM briefing:** the Actions job, the Gemini prompt, the fallback list, the AI_ENGINE switch, and the New Openings section. Done when a full week of briefings lands by 6:00 AM.
3. **Learning from taps:** tagging, the event log, scoring, "Why am I seeing this?", reset. Done when two weeks of taps visibly reshape the feed.
4. **Live data and alerts:** box-score strip (scores, lines, index levels, prices) and line-move push alerts with thresholds in Settings. Done when an NFL Sunday's alerts arrive within 15 min of the move.
5. **Offline and polish:** saved stories readable in airplane mode, dark mode, the subscription slot ready for later.

**Next step:** Phase 1. Start with the Front Page mock-up.

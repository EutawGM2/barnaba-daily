# Barnaba Daily

A personal, newspaper-style news app (iPhone home-screen web app) hosted on Cloudflare.
See `CLAUDE.md` for the full brief.

- `public/` — the app (HTML, CSS, JS, service worker, icons)
- `src/worker.js` — the Cloudflare Worker: serves the app and a small JSON API, and ranks stories from your taps
- `src/live.js` — the Worker's cron (every 5 min): live scores, lines, prices, line-move alerts, and starting the GitHub jobs on time
- `src/markets.js` — the Markets ticker lookup (Yahoo chart and search, passed through)
- `src/push.js` — web push (VAPID + aes128gcm) with WebCrypto
- `migrations/` — D1 database tables
- `ingest/` — the robots (Python): news + topic tags (`ingest.py`, `tags.py`), the 6 AM briefing (`briefing.py`), license notices (`openings.py`), festivals for The Trade's Events page (`festivals.py`: news, festival calendars, Eventbrite and yearly festival lists), the Markets pages: holdings, index board, calendar and earnings (`markets.py`)
- `.github/workflows/` — `deploy` (on push to main), `ingest`, `briefing`, `openings` (started by the Worker; GitHub schedules are backups),
  `feed-check` and `live-check` (tests on work branches)

## Secrets (GitHub → Settings → Secrets and variables → Actions)

`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `GEMINI_API_KEY`, `FINNHUB_API_KEY`, `ODDS_API_KEY`,
`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (alerts), `DISPATCH_TOKEN` (fine-grained token with Actions: read and write on
this repo, so the Worker can start the jobs on time). The deploy workflow passes the ones the Worker needs to it.

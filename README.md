# Barnaba Daily

A personal, newspaper-style news app (iPhone home-screen web app) hosted on Cloudflare.
See `CLAUDE.md` for the full brief.

- `public/` — the app (HTML, CSS, JS, service worker, icons)
- `src/worker.js` — the Cloudflare Worker: serves the app and a small JSON API
- `migrations/` — D1 database tables
- `ingest/` — the news robot (Python), run every 30 minutes by GitHub Actions
- `.github/workflows/` — `deploy` (on push to main), `ingest` (every 30 min), `feed-check` (tests every feed URL)

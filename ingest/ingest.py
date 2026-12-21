"""Barnaba Daily ingest: fetch every feed, drop Fox News, dedupe, and write new stories to D1.

Runs in GitHub Actions every 30 minutes.
  python ingest/ingest.py           fetch and write to D1
  python ingest/ingest.py --check   fetch only; report which feeds work (no D1 writes)

Environment: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, FINNHUB_API_KEY (optional),
D1_DATABASE_ID (optional; looked up by name otherwise).
"""
from __future__ import annotations

import calendar
import hashlib
import json
import html
import os
import re
import sys
import time
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import feedparser
import requests

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudflare import D1, KV  # noqa: E402
from feeds import BLOCKED_DOMAINS, BLOCKED_SOURCES, CHAINS, DEFAULT_WATCHLISTS, FEEDS, NEAR_HOME, NEAR_REASON, TEAMS, gnews  # noqa: E402
from tags import BATCH, MAX_CALLS, OFF, tag_stories  # noqa: E402
import civic  # noqa: E402
import airquality  # noqa: E402
import events as local_events  # noqa: E402
import trade_desk  # noqa: E402

MAX_AGE = 3 * 86400        # ignore stories older than this
KEEP_FOR = 10 * 86400      # delete stories older than this (saved stories live in their own table)
UA = "Mozilla/5.0 (compatible; BarnabaDailyBot/1.0; personal news reader)"
NOW = int(time.time())
CHECK = "--check" in sys.argv

session = requests.Session()
session.headers["User-Agent"] = UA


# ---------------------------------------------------------------- helpers
def domain(url: str) -> str:
    host = (urlsplit(url).hostname or "").lower()
    return host[4:] if host.startswith("www.") else host


def blocked(*urls: str, source: str = "") -> bool:
    if source and source.strip().lower() in BLOCKED_SOURCES:
        return True
    for u in urls:
        d = domain(u or "")
        if any(d == b or d.endswith("." + b) for b in BLOCKED_DOMAINS):
            return True
    return False


def canonical(url: str) -> str:
    p = urlsplit(url.strip())
    q = [(k, v) for k, v in parse_qsl(p.query, keep_blank_values=True)
         if not k.lower().startswith(("utm_", "fbclid", "gclid", "cmpid", "ocid"))]
    return urlunsplit((p.scheme.lower(), p.netloc.lower(), p.path, urlencode(q), ""))


def story_id(url: str) -> str:
    return hashlib.sha1(canonical(url).encode()).hexdigest()[:20]


def title_key(title: str) -> str:
    t = re.sub(r"[^a-z0-9 ]+", "", title.lower())
    return re.sub(r"\s+", " ", t).strip()[:120]


def clean_text(s: str, limit: int = 280) -> str:
    s = html.unescape(re.sub(r"<[^>]+>", " ", s or ""))
    s = re.sub(r"\s+", " ", s).strip()
    if len(s) > limit:
        s = s[:limit].rsplit(" ", 1)[0].rstrip(",;:—-") + "…"
    return s


def find_image(e) -> str | None:
    for key in ("media_content", "media_thumbnail"):
        for m in e.get(key) or []:
            u = m.get("url")
            if u and (m.get("medium") in (None, "image") or "image" in (m.get("type") or "image")):
                return upgrade_image(u)
    for enc in e.get("enclosures") or []:
        if (enc.get("type") or "").startswith("image") and enc.get("href"):
            return upgrade_image(enc["href"])
    blob = " ".join([e.get("summary") or ""] + [c.get("value", "") for c in e.get("content") or []])
    m = re.search(r'<img[^>]+src="(https?://[^"]+)"', blob)
    return upgrade_image(m.group(1)) if m else None


# The photo an article shares on social media (og:image), read from the top of its page. Used when the feed
# itself had no photo. Google News links are skipped: they don't lead to the article page.
OG_RE = [re.compile(r'<meta[^>]+(?:property|name)=["\'](?:og:image|twitter:image)(?::src)?["\'][^>]*content=["\']([^"\']+)', re.I),
         re.compile(r'<meta[^>]+content=["\']([^"\']+)["\'][^>]*(?:property|name)=["\'](?:og:image|twitter:image)', re.I)]
NOT_PHOTO = re.compile(r"logo|placeholder|default[-_.]|favicon|sprite|blank\.|1x1|spacer", re.I)
PAGE_PHOTO_MAX = int(os.environ.get("PAGE_PHOTO_MAX", "80"))  # per run, to keep the job quick


def page_photo(url: str) -> str | None:
    try:
        r = requests.get(url, headers={"User-Agent": UA}, timeout=8, stream=True)
        if r.status_code != 200 or "html" not in r.headers.get("content-type", "html"):
            return None
        page = r.raw.read(300_000, decode_content=True).decode("utf-8", "ignore")
        r.close()
    except Exception:
        return None
    for rx in OG_RE:
        m = rx.search(page)
        if m:
            u = html.unescape(m.group(1)).strip()
            if u.startswith("//"):
                u = "https:" + u
            if u.startswith("https://") and not NOT_PHOTO.search(u.split("?")[0]):
                return u[:1000]
    return None


def add_page_photos(stories: list[dict]) -> None:
    need = [s for s in stories if not s.get("image") and "news.google.com" not in s["url"]
            and s["url"].startswith("http")][:PAGE_PHOTO_MAX]
    if not need:
        return
    with ThreadPoolExecutor(max_workers=10) as pool:
        found = list(pool.map(lambda s: page_photo(s["url"]), need))
    got = 0
    for s, img in zip(need, found):
        s["image"] = img or ""  # "" = looked, none found, so the catch-up below doesn't try again
        got += bool(img)
    print(f"Page photos: found {got} of {len(need)} stories without one")


def backfill_photos(db: D1) -> None:
    """Catch up on recent stories saved before page photos existed (or past the per-run limit)."""
    rows = db.query("SELECT id, url FROM stories WHERE image IS NULL AND url NOT LIKE 'https://news.google.com/%' "
                    "AND published_at > ? ORDER BY published_at DESC LIMIT 60", [NOW - 3 * 86400])
    if not rows:
        return
    with ThreadPoolExecutor(max_workers=10) as pool:
        found = list(pool.map(lambda r: page_photo(r["url"]), rows))
    for r, img in zip(rows, found):
        db.query("UPDATE stories SET image = ? WHERE id = ? AND image IS NULL", [img or "", r["id"]])
    print(f"Photo catch-up: {sum(1 for f in found if f)} of {len(rows)} older stories now have one")


def upgrade_image(u: str) -> str:
    # BBC gives 240px thumbnails; ask for a larger size.
    return re.sub(r"(ichef\.bbci\.co\.uk/(?:ace/standard|news))/\d+/", r"\1/976/", u)


def published(e) -> int:
    for key in ("published_parsed", "updated_parsed"):
        t = e.get(key)
        if t:
            ts = calendar.timegm(t)
            return min(ts, NOW)
    return NOW


# ---------------------------------------------------------------- fetching
GOOGLE = threading.Semaphore(2)  # be gentle with Google News: two searches at a time


def get(url: str) -> requests.Response:
    if "news.google.com" not in url:
        return session.get(url, timeout=25)
    with GOOGLE:
        r = session.get(url, timeout=25)
        if r.status_code == 429:  # "slow down": wait, then try once more
            time.sleep(20)
            r = session.get(url, timeout=25)
        time.sleep(0.5)
        return r


def due(feed: dict) -> bool:
    """Slow-moving searches run every few hours instead of every half hour."""
    every = feed.get("every_hours")
    return CHECK or not every or time.gmtime(NOW).tm_hour % every == 0

def fetch_feed(feed: dict) -> tuple[dict, list[dict], str]:
    """Returns (feed, stories, status). If a feed fails and has a fallback, the fallback is used."""
    kind = fetch_espn if feed.get("espn") else fetch_hf_papers if feed.get("hf_papers") else fetch_rss
    feed, stories, status = kind(feed)
    if not status.startswith("ok") and feed.get("fallback"):
        _, stories, fb_status = fetch_feed(feed["fallback"])
        return feed, stories, f"{fb_status} (via Google News; the site said {status})"
    return feed, stories, status


def fetch_rss(feed: dict) -> tuple[dict, list[dict], str]:
    max_age = feed.get("max_age_days", 3) * 86400
    try:
        r = get(feed["url"])
        if r.status_code != 200:
            return feed, [], f"HTTP {r.status_code}"
        parsed = feedparser.parse(r.content)
    except Exception as ex:  # network errors, timeouts
        return feed, [], f"error: {type(ex).__name__}"
    if not parsed.entries:
        if feed.get("google") and not parsed.bozo:
            return feed, [], "ok, 0 items (no news matched)"
        return feed, [], "no items" + (" (not a valid feed)" if parsed.bozo else "")

    out, fox = [], 0
    for e in parsed.entries[:40]:
        link, title = (e.get("link") or "").strip(), clean_text(e.get("title") or "", 300)
        if not link.startswith("http") or not title:
            continue
        source = feed.get("source") or ""
        src_href = ""
        if feed.get("google"):
            src = e.get("source") or {}
            source, src_href = src.get("title") or source, src.get("href") or ""
            if source and title.endswith(" - " + source):
                title = title[: -len(source) - 3].strip()
        if not source:
            source = parsed.feed.get("title") or domain(link)
        if blocked(link, src_href, source=source):
            fox += 1
            continue
        ts = published(e)
        if NOW - ts > max_age:
            continue
        if feed.get("section") == "openings" and any(c in title.lower() for c in CHAINS):
            continue
        text = f"{title} {clean_text(e.get('summary') or '')}"
        if feed.get("require") and not all(re.search(rx, text, re.I) for rx in feed["require"]):
            continue
        if feed.get("exclude") and any(re.search(rx, text, re.I) for rx in feed["exclude"]):
            continue
        # Local stories about Severna Park and the towns around it count as priority ("Near home").
        near = feed["tab"] == "local" and re.search(NEAR_HOME, text, re.I)
        if feed.get("strip_credit"):  # Techmeme adds "(Author / Outlet)" to headlines
            title = re.sub(r"\s*\([^()]*/[^()]*\)\s*$", "", title)
        summary = "" if feed.get("google") else clean_text(e.get("summary") or "")
        if summary and title_key(summary).startswith(title_key(title)):
            summary = ""
        out.append({
            "id": story_id(link), "url": link, "title": title, "title_key": title_key(title),
            "summary": summary or None, "source": source[:200],
            "source_domain": domain(src_href or link), "image": None if feed.get("google") else find_image(e),
            "tab": feed["tab"], "section": feed.get("section"),
            "reason": reason_for(feed, title) if not near or feed.get("reason") else f"{NEAR_REASON} ({near.group(1)})",
            "is_top": 1 if feed.get("top") else 0, "priority": 1 if feed.get("priority") or near else 0,
            "watch": feed.get("team"),
            "published_at": ts, "fetched_at": NOW,
        })
    status = f"ok, {len(parsed.entries)} items, {len(out)} recent"
    if fox:
        status += f", {fox} Fox News removed"
    return feed, out, status


def fetch_espn(feed: dict) -> tuple[dict, list[dict], str]:
    """ESPN's public news API. If ESPN refuses, use ESPN stories found through Google News."""
    problem, articles = None, []
    try:
        r = session.get(feed["url"], timeout=25)
        if r.status_code != 200:
            problem = f"HTTP {r.status_code}"
        else:
            articles = r.json().get("articles") or []
    except Exception as ex:
        problem = f"error: {type(ex).__name__}"
    if problem:
        return feed, [], problem
    out = []
    for a in articles:
        link = ((a.get("links") or {}).get("web") or {}).get("href") or ""
        title = clean_text(a.get("headline") or "", 300)
        if not link.startswith("http") or not title:
            continue
        try:
            ts = min(int(datetime.fromisoformat(a["published"].replace("Z", "+00:00")).timestamp()), NOW)
        except Exception:
            ts = NOW
        if NOW - ts > MAX_AGE:
            continue
        img = next((i.get("url") for i in a.get("images") or [] if i.get("url")), None)
        out.append({
            "id": story_id(link), "url": link, "title": title, "title_key": title_key(title),
            "summary": clean_text(a.get("description") or "") or None, "source": "ESPN", "source_domain": domain(link),
            "image": img, "tab": feed["tab"], "section": None, "reason": feed.get("reason"),
            "is_top": 0, "priority": 0, "published_at": ts, "fetched_at": NOW,
        })
    return feed, out, f"ok, {len(articles)} items, {len(out)} recent"


def fetch_hf_papers(feed: dict) -> tuple[dict, list[dict], str]:
    """Hugging Face Daily Papers, from its public JSON list."""
    try:
        r = session.get(feed["url"], timeout=25)
        if r.status_code != 200:
            return feed, [], f"HTTP {r.status_code}"
        items = r.json() or []
    except Exception as ex:
        return feed, [], f"error: {type(ex).__name__}"
    out = []
    # The list is today's papers; the dates on it are the papers' own, often days older. Top-voted first.
    items = sorted(items, key=lambda it: -((it.get("paper") or {}).get("upvotes") or 0))
    for it in items[:10]:
        paper = it.get("paper") or {}
        pid, title = paper.get("id"), clean_text(it.get("title") or paper.get("title") or "", 300)
        if not pid or not title:
            continue
        try:
            when = paper.get("submittedOnDailyAt") or ""
            ts = min(int(datetime.fromisoformat(when.replace("Z", "+00:00")).timestamp()), NOW)
        except Exception:
            ts = NOW
        if NOW - ts > MAX_AGE:
            ts = NOW
        link = f"https://huggingface.co/papers/{pid}"
        out.append({
            "id": story_id(link), "url": link, "title": title, "title_key": title_key(title),
            "summary": clean_text(paper.get("ai_summary") or paper.get("summary") or "") or None,
            "source": "Hugging Face Papers", "source_domain": "huggingface.co", "image": it.get("thumbnail") or None,
            "tab": feed["tab"], "section": feed.get("section"), "reason": feed.get("reason"),
            "is_top": 0, "priority": 0, "published_at": ts, "fetched_at": NOW,
        })
    return feed, out, f"ok, {len(items)} items, {len(out)} recent"


def reason_for(feed: dict, title: str) -> str | None:
    names = feed.get("watch_names")
    if names:
        hit = next((n for n in names if n.lower() in title.lower()), None)
        return f"{hit} is on your watchlist." if hit else feed.get("reason")
    return feed.get("reason")


def finnhub_feeds(key: str, holdings: list[str]) -> tuple[dict, list[dict], str]:
    feed = {"name": "Finnhub", "tab": "markets"}
    out, errors = [], []
    frm, to = (date.today() - timedelta(days=2)).isoformat(), date.today().isoformat()
    calls = [("news", {"category": "general"}, None)] + [
        ("company-news", {"symbol": s, "from": frm, "to": to}, s) for s in holdings]
    for path, params, sym in calls:
        try:
            r = session.get(f"https://finnhub.io/api/v1/{path}", params={**params, "token": key}, timeout=25)
            if r.status_code != 200:
                errors.append(f"{sym or 'general'} HTTP {r.status_code}")
                continue
            items = r.json() or []
        except Exception as ex:
            errors.append(f"{sym or 'general'} {type(ex).__name__}")
            continue
        for it in items[:25]:
            link, title = it.get("url") or "", clean_text(it.get("headline") or "", 300)
            source = it.get("source") or "Finnhub"
            ts = int(it.get("datetime") or NOW)
            if not link.startswith("http") or not title or NOW - ts > MAX_AGE or blocked(link, source=source):
                continue
            out.append({
                "id": story_id(link), "url": link, "title": title, "title_key": title_key(title),
                "summary": clean_text(it.get("summary") or "") or None, "source": source[:200],
                "source_domain": domain(link), "image": it.get("image") or None, "tab": "markets", "section": None,
                "reason": f"{sym} is one of your holdings." if sym else None,
                "is_top": 0, "priority": 0, "published_at": min(ts, NOW), "fetched_at": NOW,
            })
    status = f"ok, {len(out)} recent" + (f"; problems: {', '.join(errors)}" if errors else "")
    return feed, out, status


def watch_teams(w: dict) -> list[str]:
    return w.get("nfl", []) + w.get("mlb", []) + w.get("soccer", [])


def team_info(team: str) -> dict:
    nick = team.split()[-1]
    return TEAMS.get(team) or {"short": f"the {nick}", "query": f'"{team}"', "words": [nick]}


def watch_reason(team: str) -> str:
    short = team_info(team)["short"]
    verb = "is" if short.lower().startswith("the usmnt") else "are"
    return f"{short[0].upper() + short[1:]} {verb} on your watchlist."


def tag_teams(stories: list[dict], teams: list[str]) -> None:
    """Mark stories about a watchlist team. A team's own search feed counts; otherwise the words must appear."""
    patterns = {t: re.compile("|".join(r"(?<!\w)" + re.escape(x) + r"(?!\w)" for x in [t] + team_info(t)["words"]))
                for t in teams}
    for s in stories:
        if s.get("watch"):
            continue
        text = f"{s['title']} {s['summary'] or ''}".replace("\u2019", "'")
        hit = next((t for t, p in patterns.items() if p.search(text)), None)
        if hit:
            s["watch"] = hit
            if not s["priority"]:
                s["reason"] = watch_reason(hit)


def watchlist_feeds(w: dict) -> list[dict]:
    feeds = []
    for team in watch_teams(w):
        t = team_info(team)
        feeds.append(gnews(t["query"], "sports", f"GN {team}", team=team, reason=watch_reason(team)))
    sup = w.get("supplier", [])
    for i in range(0, len(sup), 4):
        group = sup[i:i + 4]
        q = "(" + " OR ".join(f'"{n}"' for n in group) + ") (beer OR brewing OR brewery OR cocktail OR beverage OR spirits OR seltzer)"
        feeds.append(gnews(q, "trade", f"GN suppliers {i // 4 + 1}", days=7, watch_names=group,
                           reason="A supplier or brand on your watchlist."))
    dist = w.get("distributor", [])
    if dist:
        q = "(" + " OR ".join(f'"{n}"' for n in dist) + ") (beer OR beverage OR distributor OR distribution)"
        feeds.append(gnews(q, "trade", "GN distributors", days=7, watch_names=dist, reason="A distributor on your watchlist."))
    comp = w.get("competitor", [])
    for i in range(0, len(comp), 4):
        group = comp[i:i + 4]
        q = "(" + " OR ".join(f'"{n}"' for n in group) + ") (beer OR brewing OR cocktail OR beverage OR spirits OR seltzer)"
        feeds.append(gnews(q, "trade", f"GN competing brands {i // 4 + 1}", days=7, watch_names=group,
                           reason="A competing brand on your watchlist."))
    hold = w.get("holding", [])
    if hold:
        feeds.append(gnews("Vanguard (" + " OR ".join(hold) + ") ETF", "markets", "GN holdings", watch_names=hold,
                           reason="One of your holdings."))
    return feeds


def load_watchlists(db: D1 | None) -> dict:
    if db is None:
        return DEFAULT_WATCHLISTS
    try:
        rows = db.query("SELECT kind, value FROM watchlists")
    except Exception as ex:
        print(f"Couldn't read watchlists ({ex}); using defaults.")
        return DEFAULT_WATCHLISTS
    w: dict[str, list[str]] = {}
    for r in rows:
        w.setdefault(r["kind"], []).append(r["value"])
    return w or DEFAULT_WATCHLISTS


# ---------------------------------------------------------------- topic tags (Phase 3)
def tag_new(db: D1) -> None:
    """Give untagged stories from the last 3 days their topic tags, newest first."""
    rows = db.query("SELECT id, title, summary, source, tab, section FROM stories WHERE tags IS NULL "
                    "AND published_at > ? ORDER BY published_at DESC LIMIT ?", [NOW - 3 * 86400, BATCH * MAX_CALLS])
    research = db.query("SELECT id, title, summary, source, tab, section FROM stories WHERE tags IS NULL "
                        "AND section = 'research' ORDER BY published_at DESC LIMIT 40")
    seen = {r["id"] for r in rows}
    rows += [r for r in research if r["id"] not in seen]
    if not rows:
        print("::notice title=Topic tags::nothing new to tag")
        return
    found, status = tag_stories(rows)
    items = list(found.items())
    for i in range(0, len(items), 33):  # 3 values per story; D1 allows 100 per query
        chunk = items[i:i + 33]
        sql = ("UPDATE stories SET tags = CASE id " + " ".join(["WHEN ? THEN ?"] * len(chunk)) +
               " END WHERE id IN (" + ",".join("?" * len(chunk)) + ")")
        db.query(sql, [v for pair in chunk for v in pair] + [k for k, _ in chunk])
    off = sum(1 for v in found.values() if v == OFF)
    print(f"Topic tags: {status}; {off} off-topic")
    print(f"::notice title=Topic tags::{status}; {off} marked off-topic")


def desk_new(db: D1, watchlists: dict) -> None:
    """The Trade dashboard: let the AI sort and score trade stories from the last 3 days (see trade_desk.py)."""
    try:
        db.query("UPDATE stories SET desk = '' WHERE tab = 'trade' AND desk IS NULL AND tags = ?", [OFF])
    except Exception as ex:  # the columns arrive with migration 0009 on the next deploy
        print(f"Trade desk skipped: {ex}")
        return
    args = [NOW - 3 * 86400, trade_desk.BATCH * trade_desk.MAX_CALLS]
    try:  # also stories read before the coverage areas were added (migration 0010)
        rows = db.query("SELECT id, title, summary, source FROM stories WHERE tab = 'trade' AND published_at > ? "
                        "AND (desk IS NULL OR (cov IS NULL AND desk != '')) ORDER BY published_at DESC LIMIT ?", args)
        has_cov = True
    except Exception:
        rows = db.query("SELECT id, title, summary, source FROM stories WHERE tab = 'trade' AND desk IS NULL "
                        "AND published_at > ? ORDER BY published_at DESC LIMIT ?", args)
        has_cov = False
    if not rows:
        return
    found, status = trade_desk.read_stories(rows, watchlists.get("supplier", []),
                                            watchlists.get("distributor", []) + watchlists.get("competitor", []))
    for sid, r in found.items():
        db.query("UPDATE stories SET desk = ?, impact = ?, point = ?, opp = ? WHERE id = ?",
                 [r["desk"], r["impact"], r["point"], r["opp"], sid])
        if has_cov:
            db.query("UPDATE stories SET cov = ? WHERE id = ?", [r["cov"] or "", sid])
    opps = sum(1 for r in found.values() if r["opp"])
    print(f"Trade desk: {status}; {opps} opportunities")
    print(f"::notice title=Trade desk::{status}; {opps} opportunities")


# ---------------------------------------------------------------- main
COLUMNS = ["id", "url", "title", "title_key", "summary", "source", "source_domain", "image", "tab", "section",
           "reason", "is_top", "priority", "watch", "published_at", "fetched_at"]


def main():
    db = None if CHECK else D1()
    watchlists = load_watchlists(db)
    if not watch_teams(watchlists) or "soccer" not in watchlists:
        watchlists = {**watchlists, "soccer": watchlists.get("soccer") or DEFAULT_WATCHLISTS["soccer"]}
    feeds = [f for f in FEEDS + watchlist_feeds(watchlists) if due(f)]

    with ThreadPoolExecutor(max_workers=12) as pool:
        results = list(pool.map(fetch_feed, feeds))
    key = os.environ.get("FINNHUB_API_KEY", "").strip()
    holdings = watchlists.get("holding", [])
    results.append(finnhub_feeds(key, holdings) if key else ({"name": "Finnhub"}, [], "skipped (no FINNHUB_API_KEY)"))

    # Report
    lines, failed = [], []
    for feed, stories, status in results:
        lines.append(f"{feed['name']}: {status}")
        if not status.startswith("ok"):
            failed.append(feed["name"])
    print("\n".join(lines))
    report = "%0A".join(l.replace("%", "%25") for l in lines)
    print(f"::notice title=Feeds ({len(results) - len(failed)} of {len(results)} working)::{report}")
    if failed:
        print(f"::warning title=Feeds not working::{', '.join(failed)}")

    # Dedupe within this run: prefer the outlet's own feed over Google News, and stories with photos.
    best: dict[str, dict] = {}
    for _, stories, _ in results:
        for s in stories:
            k = s["title_key"]
            cur = best.get(k)
            if cur is None:
                best[k] = s
                continue
            if s["priority"] != cur["priority"]:
                keep = s if s["priority"] else cur
            elif bool(s["section"]) != bool(cur["section"]):
                keep = s if s["section"] else cur  # e.g. a TechCrunch AI story belongs in the AI box
            else:
                keep = s if (s["image"] and not cur["image"]) else cur
            best[k] = {**keep, "is_top": max(s["is_top"], cur["is_top"]), "watch": keep.get("watch") or s.get("watch") or cur.get("watch"),
                       "summary": keep["summary"] or s["summary"] or cur["summary"]}
    seen_ids, stories = set(), []
    for s in best.values():
        if s["id"] not in seen_ids:
            seen_ids.add(s["id"])
            stories.append(s)
    for s in stories:
        s.setdefault("watch", None)
    tag_teams(stories, watch_teams(watchlists))
    by_team = {t: sum(1 for s in stories if s["watch"] == t) for t in watch_teams(watchlists)}
    print(f"{len(stories)} unique recent stories; about your teams: {by_team}")
    print(f"::notice title=Your teams::{', '.join(f'{t}: {n}' for t, n in by_team.items())}")
    if CHECK:
        if os.environ.get("GEMINI_API_KEY") or os.environ.get("ANTHROPIC_API_KEY"):
            pool = [s for s in stories if s["tab"] in ("local", "film") or s["section"] in ("intel", "business")]
            sample = (pool[::max(1, len(pool) // BATCH)])[:BATCH]  # a spread across the new sections
            found, status = tag_stories(sample)
            preview = "%0A".join(f"[{s['section'] or s['tab']}] {found.get(s['id'], '?')} <- {s['title'][:70]}".replace("%", "%25") for s in sample)
            print(f"::notice title=Topic tags test ({status})::{preview}")
            pool = [s for s in stories if s["tab"] == "trade"]
            pool.sort(key=lambda s: (s["section"] not in ("opps", "market"), -s["published_at"]))
            sample = pool[:12] + [s for s in pool if s["section"] not in ("opps", "market")][:8]
            got, status = trade_desk.read_stories(sample, watchlists.get("supplier", []), watchlists.get("distributor", []))
            lines = []
            for s in sample:
                r = got.get(s["id"]) or {}
                o = json.loads(r["opp"]) if r.get("opp") else None
                lines.append(f"[{s['section'] or '-'}] {r.get('desk')} <{r.get('cov')}> i{r.get('impact')} {s['title'][:60]} :: {r.get('point')}"
                             + (f" :: OPP {o['type']} / {o['brand']} / {o['scores']}" if o else ""))
            print(f"::notice title=Trade desk test ({status})::" + "%0A".join(l.replace("%", "%25") for l in lines))
        sample = [s for s in stories if not s["image"] and "news.google.com" not in s["url"]][:30]
        add_page_photos(sample)
        print(f"::notice title=Page photos test::{sum(1 for s in sample if s['image'])} of {len(sample)} found%0A"
              + "%0A".join(f"{s['source']}: {s['image'][:80] or '-'}".replace("%", "%25") for s in sample[:12]))
        found_events, report, _ = local_events.collect()
        near = sum(e["near"] for e in found_events)
        sample = "%0A".join(f"{datetime.fromtimestamp(e['start_at'], local_events.NY):%a %b %d %I:%M %p} {e['title'][:60]} ({e['venue'] or e['source']})".replace("%", "%25")
                            for e in found_events[:15])
        print(f"::notice title=Local events ({len(found_events)} found, {near} near home)::{'%0A'.join(report)}%0A{sample}")
        air, report = airquality.collect()
        balt = next((a for a in (air or {}).get("areas", []) if a["name"] == "Metro Baltimore"), None)
        lines = [report] + ([f"{d['date']}: {d['aqi']} {d['cat']} ({d['pollutant']}){' ACTION DAY' if d['action'] else ''}" for d in balt["days"]]
                            + [f"Yesterday: {balt['yesterday']}", f"Discussion: {balt['discussion'][:300]}"] if balt else ["Metro Baltimore not found"])
        print("::notice title=Air quality forecast (Metro Baltimore)::" + "%0A".join(l.replace("%", "%25") for l in lines))
        found_civic, report, _ = civic.collect()
        def civic_line(c):
            when = f"{datetime.fromtimestamp(c['at'], civic.NY):%a %b %d %I:%M %p} " if c["at"] else ""
            return f"[{c['kind']}] {when}{c['title'][:90]} ({c['status'] or c['detail'] or '-'}) {c['url'][:80]}"
        print(f"::notice title=County government ({len(found_civic)} found)::"
              + "%0A".join(l.replace("%", "%25") for l in report + [civic_line(c) for c in found_civic[:25]]))
        return

    existing = db.query("SELECT id, title_key FROM stories WHERE published_at > ?", [NOW - 61 * 86400])
    known_ids = {r["id"] for r in existing}
    known_titles = {r["title_key"] for r in existing}
    new = [s for s in stories if s["id"] not in known_ids and s["title_key"] not in known_titles]
    add_page_photos(new)

    per = 100 // len(COLUMNS)  # D1 allows 100 bound values per query
    placeholders = "(" + ",".join("?" * len(COLUMNS)) + ")"
    for i in range(0, len(new), per):
        chunk = new[i:i + per]
        sql = f"INSERT OR IGNORE INTO stories ({','.join(COLUMNS)}) VALUES " + ",".join([placeholders] * len(chunk))
        db.query(sql, [s[c] for s in chunk for c in COLUMNS])
    # A story we already have may now come from a priority source or turn out to be about a watchlist team.
    new_ids = {n["id"] for n in new}
    for s in stories:
        if s["id"] in new_ids or not (s["title_key"] in known_titles or s["id"] in known_ids):
            continue
        if s["priority"]:
            db.query("UPDATE stories SET priority = 1, reason = ? WHERE (id = ? OR title_key = ?) AND priority = 0",
                     [s["reason"], s["id"], s["title_key"]])
        if s["watch"]:
            db.query("UPDATE stories SET watch = ? WHERE (id = ? OR title_key = ?) AND watch IS NULL",
                     [s["watch"], s["id"], s["title_key"]])
    tag_new(db)
    desk_new(db, watchlists)
    backfill_photos(db)
    refresh_events(db)
    try:
        print(airquality.refresh(KV()))
    except Exception as ex:  # noqa: BLE001  (never let the air forecast stop the news)
        print(f"::warning title=Air quality::{ex}")
    db.query("DELETE FROM stories WHERE published_at < ? AND (section IS NULL OR section != 'research')", [NOW - KEEP_FOR])
    db.query("DELETE FROM stories WHERE published_at < ? AND section = 'research'", [NOW - 60 * 86400])
    print(f"Wrote {len(new)} new stories to D1.")
    print(f"::notice title=Ingest::{len(new)} new stories added")


def refresh_events(db: D1) -> None:
    """Local events: re-read the calendars when the saved ones are more than 3 hours old."""
    try:
        last = (db.query("SELECT MAX(fetched_at) AS m FROM local_events") or [{}])[0].get("m") or 0
    except Exception as ex:  # the events table arrives with the next deploy
        print(f"Events skipped: {ex}")
        return
    if NOW - last < 3 * 3600 - 300:
        return
    found, report, ok = local_events.collect()
    local_events.save(db, found, ok, NOW)
    print("Events: " + "; ".join(report))
    try:
        items, report, ok = civic.collect()
        civic.save(db, items, ok, NOW)
        print("County government: " + "; ".join(report))
    except Exception as ex:  # the civic table arrives with the next deploy
        print(f"County government skipped: {ex}")


if __name__ == "__main__":
    main()

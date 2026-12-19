"""Film → Box Office, Release Calendar and Awards. Builds one summary and saves it to KV (key "film").

  Box Office:  the latest weekend's top 10 from Box Office Mojo's public weekend chart (no key needed).
  Calendar:    in theaters this week, coming soon, and the newest movies on each streaming service, from TMDB.
               Needs the TMDB_API_KEY secret (a free TMDB account). Without it the page says so.
               TMDB's terms bar its data from AI use, so none of it goes to the AI.
  Awards:      the season's key dates from the Awards Watch calendar, and the front-runners in the big
               categories, which the AI picks out from the app's own Awards Season stories (with links).

The AI writes one short line on the weekend box office and the front-runners, from the box office chart and the
app's own film stories only. If the AI fails, the page shows the chart and dates without them.

Usage: python ingest/film.py [--dry-run]   (--dry-run prints what it finds and saves nothing)
"""
from __future__ import annotations

import html
import json
import os
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import requests

sys.path.insert(0, os.path.dirname(__file__))

DRY = "--dry-run" in sys.argv
NY = ZoneInfo("America/New_York")
UA = {"User-Agent": "Mozilla/5.0 (BarnabaDaily personal news app)"}
BOM = "https://www.boxofficemojo.com"
TMDB = "https://api.themoviedb.org/3"
IMG = "https://image.tmdb.org/t/p/w185"
AW_URL = "https://awardswatch.com/2026-2027-film-awards-calendar/"
# Streaming services for "New on streaming" (TMDB provider ids, US).
SERVICES = [("netflix", "Netflix", 8), ("max", "HBO Max", 1899), ("disney", "Disney+", 337), ("prime", "Prime Video", 9),
            ("apple", "Apple TV", 350), ("peacock", "Peacock", 386), ("paramount", "Paramount+", 2303), ("hulu", "Hulu", 15)]


def get(url: str, **kw) -> requests.Response:
    for attempt in range(3):
        try:
            r = requests.get(url, headers=UA, timeout=30, **kw)
            if r.status_code < 500:
                return r
        except requests.RequestException as e:
            print(f"  {url}: {e}")
        time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"no answer from {url}")


def text(h: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", h or ""))).strip()


def money(s: str) -> int | None:
    d = re.sub(r"[^\d]", "", s or "")
    return int(d) if d else None


# ------------------------------------------------------------------------------------------------ Box Office
def box_office() -> dict | None:
    today = datetime.now(NY).date()
    links: list[str] = []
    for year in (today.year, today.year - 1):
        page = get(f"{BOM}/weekend/by-year/{year}/").text
        for m in re.findall(r'href="(/weekend/\d{4}W\d{2}/)', page):
            if m not in links:
                links.append(m)
    # The year page lists weekends newest first, and can list one that hasn't happened yet (an empty chart).
    links.sort(key=lambda u: re.search(r"(\d{4})W(\d{2})", u).groups(), reverse=True)
    for path in links[:4]:
        page = get(BOM + path).text
        table = re.search(r"<table[^>]*mojo-body-table.*?</table>", page, re.S)
        if not table:
            continue
        heads = [(re.search(r'title="([^"]+)"', th) or [None, text(th)])[1] for th in re.findall(r"<th.*?</th>", table.group(0), re.S)]
        rows = []
        for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", table.group(0), re.S)[1:]:
            cells = re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)
            if len(cells) < 9:
                continue
            c = dict(zip(heads, cells))
            rel = re.search(r'href="(/release/rl\d+/)', c.get("Release", ""))
            weeks = text(c.get("Weeks", "")) if "Weeks" in c else ""
            rows.append({
                "rank": int(text(c.get("Rank", "0")) or 0),
                "lw": text(c.get("Rank Last Week", "")) or None,
                "title": text(c.get("Release", "")),
                "url": BOM + rel.group(1) if rel else BOM + path,
                "gross": money(text(c.get("Weekend Gross", ""))),
                "change": text(c.get("Gross Change/Week", "")) or None,
                "theaters": money(text(c.get("Number of Theaters", ""))),
                "avg": money(text(c.get("Per Theater Average Gross", ""))),
                "total": money(text(c.get("Total Gross", ""))),
                "weeks": int(weeks) if weeks.isdigit() else None,
                "distributor": text(c.get("Distributor", "")) or None,
                "new": text(c.get("New This Week", "")).lower() in ("true", "new") or text(c.get("Rank Last Week", "")) in ("", "-"),
                "estimated": "estimat" in tr.lower(),
            })
        if len(rows) < 3:
            continue
        title = text((re.search(r"<h1[^>]*>(.*?)</h1>", page, re.S) or [None, ""])[1])
        dates = text((re.search(r"<h4[^>]*>(.*?)</h4>", page, re.S) or [None, ""])[1])
        total = sum(r["gross"] or 0 for r in rows)
        print(f"Box office: {title} {dates}: {len(rows)} films, top 10 ${sum(r['gross'] or 0 for r in rows[:10]):,}")
        return {"weekend": title, "dates": dates, "url": BOM + path, "rows": rows[:10], "all_gross": total,
                "estimated": any(r["estimated"] for r in rows[:10]) or "estimat" in page[:50000].lower() and "actual" not in dates.lower()}
    print("Box office: no weekend chart found")
    return None


# ------------------------------------------------------------------------------------------------ Calendar (TMDB)
def tmdb(path: str, **params) -> dict:
    key = os.environ["TMDB_API_KEY"].strip()
    # A long "read access token" goes in a header; the short "API key" goes in the address.
    if len(key) > 60:
        r = requests.get(f"{TMDB}{path}", params=params, headers={**UA, "Authorization": f"Bearer {key}"}, timeout=30)
    else:
        r = requests.get(f"{TMDB}{path}", params={**params, "api_key": key}, headers=UA, timeout=30)
    r.raise_for_status()
    return r.json()


def film_card(m: dict, when: str | None = None) -> dict:
    return {"id": m.get("id"), "title": m.get("title"), "date": when or m.get("release_date") or None,
            "poster": f"{IMG}{m['poster_path']}" if m.get("poster_path") else None,
            "overview": (m.get("overview") or "")[:280], "url": f"https://www.themoviedb.org/movie/{m.get('id')}",
            "pop": round(m.get("popularity") or 0, 1)}


def theatrical_date(movie_id: int) -> str | None:
    """The US theatrical date (TMDB release types 2 and 3), which is what the calendar means by 'opens'."""
    d = tmdb(f"/movie/{movie_id}/release_dates")
    for c in d.get("results", []):
        if c.get("iso_3166_1") == "US":
            ds = sorted(x["release_date"][:10] for x in c.get("release_dates", []) if x.get("type") in (2, 3))
            if ds:
                return ds[0]
    return None


def calendar() -> dict | None:
    if not os.environ.get("TMDB_API_KEY", "").strip():
        print("Calendar: no TMDB_API_KEY secret yet, skipped")
        return None
    today = datetime.now(NY).date()
    # This week: Monday to Sunday around today, so Friday's openings show all week.
    mon = today - timedelta(days=today.weekday())
    sun = mon + timedelta(days=6)
    end = today + timedelta(days=120)
    found: dict[int, dict] = {}
    for page in range(1, 9):
        d = tmdb("/discover/movie", region="US", with_release_type="2|3", sort_by="primary_release_date.asc",
                 **{"release_date.gte": mon.isoformat(), "release_date.lte": end.isoformat()},
                 include_adult="false", page=page, language="en-US")
        for m in d.get("results", []):
            found[m["id"]] = m
        if page >= d.get("total_pages", 1):
            break
    # Keep the films people will hear about: wide releases and anything with some buzz.
    films = [m for m in found.values() if (m.get("popularity") or 0) >= 4 or (m.get("vote_count") or 0) >= 20]
    films.sort(key=lambda m: -(m.get("popularity") or 0))
    films = films[:60]
    cards = []
    for m in films:
        when = theatrical_date(m["id"]) or m.get("release_date")
        if when and mon.isoformat() <= when <= end.isoformat():
            cards.append(film_card(m, when))
    cards.sort(key=lambda c: (c["date"], -c["pop"]))
    this_week = [c for c in cards if c["date"] <= sun.isoformat()]
    coming = [c for c in cards if c["date"] > sun.isoformat()]
    streaming = []
    for key, name, pid in SERVICES:
        d = tmdb("/discover/movie", watch_region="US", with_watch_providers=pid, with_watch_monetization_types="flatrate",
                 sort_by="primary_release_date.desc", **{"primary_release_date.lte": today.isoformat(),
                 "primary_release_date.gte": (today - timedelta(days=400)).isoformat(), "vote_count.gte": 5},
                 include_adult="false", language="en-US")
        picks = [film_card(m) for m in d.get("results", [])[:8]]
        streaming.append({"key": key, "name": name, "films": picks})
    print(f"Calendar: {len(this_week)} this week, {len(coming)} coming, {sum(len(s['films']) for s in streaming)} streaming")
    return {"this_week": this_week, "coming": coming[:50], "streaming": streaming, "week": [mon.isoformat(), sun.isoformat()]}


# ------------------------------------------------------------------------------------------------ Awards
MONTHS = "JANUARY FEBRUARY MARCH APRIL MAY JUNE JULY AUGUST SEPTEMBER OCTOBER NOVEMBER DECEMBER".split()
# The dates that matter to a film fan, not every regional critics group.
MAJOR = re.compile(
    r"(Golden Globe (Awards|nominations)|Critics Choice Awards( nominations)?|Oscar (nominations|shortlists)\b|"
    r"Academy Awards|Oscars? ceremony|Actor Awards( nominations)?|Screen Actors Guild|Directors Guild of America (Awards|nominations)|"
    r"Producers Guild of America (Awards|Theatrical Feature Film nominations)|Writers Guild (of America )?(Awards|nominations)|"
    r"BAFTA (Film )?(Awards|nominations|longlists)|EE BAFTA|Independent Spirit Awards( nominations)?|Sundance Film Festival|"
    r"Berlin(ale| International Film Festival)|National Board of Review|AFI Awards|Gotham Awards|Annie Awards)", re.I)
MINOR = re.compile(r"voting|luncheon|tea party|party|documentary feature|deadline|screening|submissions|below the line|shortlists? (?!\()", re.I)
# If the calendar page can't be read, these confirmed dates still show.
FALLBACK = [
    ("2027-01-03", "Critics Choice Awards"), ("2027-01-10", "Golden Globe Awards"),
    ("2027-01-21", "Oscar nominations"), ("2027-02-21", "BAFTA Film Awards"), ("2027-02-27", "PGA Awards"),
    ("2027-02-28", "Actor Awards (SAG)"), ("2027-03-14", "The Oscars (99th Academy Awards)"),
]


def awards_calendar() -> list[dict]:
    try:
        page = get(AW_URL).text
        body = text(page[page.find("entry-content"):])
        out = []
        for mm in re.finditer(rf"({'|'.join(MONTHS)}) (\d{{4}})(.*?)(?=(?:{'|'.join(MONTHS)}) \d{{4}}|$)", body):
            month, year, chunk = MONTHS.index(mm.group(1)) + 1, int(mm.group(2)), mm.group(3)
            for e in re.finditer(r"(\d{1,2})(?:st|nd|rd|th)(?:\s*[-–]\s*\d{1,2}(?:st|nd|rd|th))?\s*[–-]\s*(.+?)(?=\s\d{1,2}(?:st|nd|rd|th)\b|$)", chunk):
                name = re.sub(r"\s*[–-]\s*(winners|nominations|shortlists)\s*$", "", e.group(2)).strip(" –-")
                name = re.sub(r"\s*\([A-Za-z\s]+\)", "", name).strip(" –-")
                if not MAJOR.search(name) or MINOR.search(name) or len(name) > 90:
                    continue
                try:
                    day = date(year, month, int(e.group(1)))
                except ValueError:
                    continue
                out.append({"date": day.isoformat(), "name": name})
        seen, events = set(), []
        for e in sorted(out, key=lambda x: x["date"]):
            k = (e["date"], e["name"].lower())
            if k not in seen:
                seen.add(k)
                events.append(e)
        # The big confirmed dates always show, even if the page words them differently.
        have = {e["date"] for e in events}
        events += [{"date": d, "name": n} for d, n in FALLBACK if d not in have]
        events.sort(key=lambda x: x["date"])
        if len(events) >= 5:
            print(f"Awards: {len(events)} key dates from the Awards Watch calendar")
            return events
        print(f"Awards: only {len(events)} dates read from the calendar, using the fallback list")
    except Exception as ex:  # noqa: BLE001
        print(f"Awards: calendar not read ({ex}), using the fallback list")
    return [{"date": d, "name": n} for d, n in FALLBACK]


# ------------------------------------------------------------------------------------------------ the AI's lines
CATEGORIES = ["Best Picture", "Best Director", "Best Actor", "Best Actress", "Best Supporting Actor", "Best Supporting Actress"]


def ai_notes(box: dict | None) -> dict:
    """One call: a line on the weekend box office, and front-runners from the app's own awards stories."""
    try:
        from cloudflare import D1
        import ai
        db = D1()
        since = int(time.time()) - 21 * 86400
        stories = db.query(
            "SELECT id, title, summary, source, url, tags, published_at FROM stories WHERE tab = 'film' AND published_at > ? "
            "AND (tags LIKE '%awards season%' OR tags LIKE '%box office%') ORDER BY published_at DESC LIMIT 80", [since])
    except Exception as ex:  # noqa: BLE001
        print(f"AI notes: couldn't read stories ({ex})")
        return {}
    awards = [s for s in stories if "awards season" in (s.get("tags") or "")][:50]
    boxs = [s for s in stories if "box office" in (s.get("tags") or "") and s["published_at"] > time.time() - 5 * 86400][:12]
    if not awards and not box:
        return {}
    lines = [f"[{s['id']}] {s['title']} ({s.get('source') or ''}): {(s.get('summary') or '')[:240]}" for s in awards]
    blines = [f"[{s['id']}] {s['title']}: {(s.get('summary') or '')[:200]}" for s in boxs]
    chart = "\n".join(f"{r['rank']}. {r['title']}: weekend ${r['gross'] or 0:,}, change {r['change'] or 'new'}, total ${r['total'] or 0:,}"
                      for r in (box or {}).get("rows", []))
    system = ("You write short notes for a personal film news page. Use ONLY the facts given below; never add outside "
              "knowledge, names or numbers. Plain, newspaper-style English. Return JSON only.")
    prompt = (
        f"Weekend box office chart ({(box or {}).get('weekend', 'none')}):\n{chart or 'none'}\n\n"
        f"Recent box office stories:\n{chr(10).join(blines) or 'none'}\n\n"
        f"Recent awards season stories:\n{chr(10).join(lines) or 'none'}\n\n"
        "Return {\"box_office\": \"one or two sentences on the weekend: what won, anything notable, from the chart and "
        "stories only (empty string if no chart)\", \"frontrunners\": [{\"category\": one of "
        f"{json.dumps(CATEGORIES)}, \"picks\": [{{\"name\": \"film or person (with film)\", \"why\": \"under 15 words, "
        "from the stories\", \"story\": \"id of the story that supports it\"}}] (up to 3 picks, best placed first)}], "
        "\"buzz\": \"one sentence on where the race stands this week, or empty\"}. A pick counts if the stories show it "
        "winning or being nominated for a precursor award (critics groups, Golden Globes, Critics Choice, guilds, Oscar "
        "shortlists) or being called a front-runner or contender. Include a category whenever at least one such pick "
        "appears. Every pick needs a story id from the list. Write money in short form, like $14.4 million.")
    try:
        out, used = ai.generate_json(system, prompt, models=ai.GEMINI_MODELS + ["gemini-flash-lite-latest"], tries=2)
        print(f"AI notes by {used}")
    except Exception as ex:  # noqa: BLE001
        print(f"AI notes failed ({ex}); the page shows the chart and dates without them")
        return {}
    by_id = {str(s["id"]): s for s in awards}
    print(f"AI notes: {len(awards)} awards stories, {len(out.get('frontrunners') or [])} categories returned")
    fr = []
    for c in out.get("frontrunners") or []:
        if c.get("category") not in CATEGORIES:
            continue
        picks = []
        for p in (c.get("picks") or [])[:3]:
            s = by_id.get(str(p.get("story")))
            if s and p.get("name"):  # drop any pick the stories don't back up
                picks.append({"name": str(p["name"])[:80], "why": str(p.get("why") or "")[:140],
                              "story": {"id": s["id"], "title": s["title"], "url": s["url"], "source": s.get("source")}})
        if picks:
            fr.append({"category": c["category"], "picks": picks})
    fr.sort(key=lambda c: CATEGORIES.index(c["category"]))
    return {"box_line": str(out.get("box_office") or "")[:400] if box else "", "frontrunners": fr,
            "buzz": str(out.get("buzz") or "")[:300]}


def main() -> None:
    result = {"updated": int(time.time())}
    try:
        result["box_office"] = box_office()
    except Exception as ex:  # noqa: BLE001
        print(f"Box office failed: {ex}")
        result["box_office"] = None
    try:
        result["calendar"] = calendar()
    except Exception as ex:  # noqa: BLE001
        print(f"Calendar failed: {ex}")
        result["calendar"] = None
    result["awards"] = {"events": awards_calendar(), "source": AW_URL}
    notes = ai_notes(result["box_office"]) if os.environ.get("CLOUDFLARE_API_TOKEN") else {}
    if result["box_office"] is not None:
        result["box_office"]["line"] = notes.get("box_line", "")
    result["awards"]["frontrunners"] = notes.get("frontrunners", [])
    result["awards"]["buzz"] = notes.get("buzz", "")
    if DRY:
        print(json.dumps(result, indent=1)[:12000])
        return
    from cloudflare import KV
    kv = KV()
    # If one part failed this time, keep the last good copy of it rather than blanking the page.
    old = kv.get("film") or {}
    for k in ("box_office", "calendar"):
        if result.get(k) is None and old.get(k):
            result[k] = old[k]
    if not result["awards"]["frontrunners"] and (old.get("awards") or {}).get("frontrunners"):
        result["awards"]["frontrunners"] = old["awards"]["frontrunners"]
        result["awards"]["buzz"] = old["awards"].get("buzz", "")
    kv.put("film", result)
    print("Saved to KV: film")


if __name__ == "__main__":
    main()

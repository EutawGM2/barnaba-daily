"""Upcoming local events for Barnaba Daily: the Front Page's "Around Town" box and the Local tab.

Sources (all public calendars, read the way they are offered):
  - Eye On Annapolis community calendar (WordPress "The Events Calendar" JSON)
  - Annapolis Maritime Museum (same calendar software)
  - Anne Arundel County Public Library: Severna Park, Broadneck and Annapolis branches (iCal), without the
    daily storytimes, which would fill the box every day
Events for the next three weeks are kept in D1; past ones are cleared out.
"""
from __future__ import annotations

import hashlib
import html
import re
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import requests

NY = ZoneInfo("America/New_York")
UA = "Mozilla/5.0 (compatible; BarnabaDailyBot/1.0; personal news reader)"
DAYS_AHEAD = 21
NEAR = re.compile(r"Severna Park|Arnold|Millersville|Pasadena|Broadneck|Benfield|Magothy|Cape St", re.I)
TRIBE = [
    ("Eye On Annapolis", "https://www.eyeonannapolis.net/wp-json/tribe/events/v1/events"),
    ("Annapolis Maritime Museum", "https://www.amaritime.org/wp-json/tribe/events/v1/events"),
]
LIBRARY_ICAL = "https://www.aacpl.net/events/feed/ical"
# Library branches near home (by street address in the calendar), and the name to show.
BRANCHES = {"45 W. McKinsey": "Severna Park Library", "1275 Green Holly": "Broadneck Library",
            "1410 West Street": "Annapolis Library"}
SKIP_CATEGORIES = re.compile(r"Storytimes|Kindergarten Readiness", re.I)


def _id(source: str, key: str) -> str:
    return hashlib.sha1(f"{source}|{key}".encode()).hexdigest()[:16]


def _clean(s: str | None) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()


def _local(s: str) -> int:
    return int(datetime.strptime(s, "%Y-%m-%d %H:%M:%S").replace(tzinfo=NY).timestamp())


def tribe(name: str, url: str, start: datetime, end: datetime) -> tuple[list[dict], str]:
    out, page = [], 1
    while page <= 4:
        r = requests.get(url, params={"start_date": start.strftime("%Y-%m-%d"), "end_date": end.strftime("%Y-%m-%d 23:59:59"),
                                      "per_page": 50, "page": page}, headers={"User-Agent": UA}, timeout=30)
        if r.status_code == 404 and page > 1:
            break
        if r.status_code != 200:
            return out, f"HTTP {r.status_code}"
        j = r.json()
        for e in j.get("events", []):
            v = e.get("venue") or {}
            v = v if isinstance(v, dict) else {}
            venue, town = _clean(v.get("venue")), _clean(v.get("city"))
            title = _clean(e.get("title"))
            if not title or not e.get("start_date"):
                continue
            out.append({
                "id": _id(name, str(e.get("id") or e.get("url"))), "title": title[:200], "url": e.get("url"),
                "start_at": _local(e["start_date"]), "end_at": _local(e["end_date"]) if e.get("end_date") else None,
                "all_day": 1 if e.get("all_day") else 0, "venue": venue[:120] or None, "town": town[:60] or None,
                "source": name, "near": 1 if NEAR.search(f"{venue} {town} {title}") else 0,
            })
        if page >= int(j.get("total_pages") or 1):
            break
        page += 1
    return out, f"ok, {len(out)} events"


def _ical_time(v: str) -> tuple[int, int]:
    """iCal DTSTART value: '20261215T150000Z' (UTC), '20261215T150000' (local) or '20261215' (all day)."""
    if re.fullmatch(r"\d{8}", v):
        return int(datetime.strptime(v, "%Y%m%d").replace(tzinfo=NY).timestamp()), 1
    if v.endswith("Z"):
        return int(datetime.strptime(v, "%Y%m%dT%H%M%SZ").replace(tzinfo=ZoneInfo("UTC")).timestamp()), 0
    return int(datetime.strptime(v, "%Y%m%dT%H%M%S").replace(tzinfo=NY).timestamp()), 0


def library(start: datetime, end: datetime) -> tuple[list[dict], str]:
    r = requests.get(LIBRARY_ICAL, headers={"User-Agent": UA}, timeout=60)
    if r.status_code != 200:
        return [], f"HTTP {r.status_code}"
    text = re.sub(r"\r?\n[ \t]", "", r.text)  # unfold long lines
    lo, hi = start.timestamp(), end.timestamp()
    out = []
    for block in text.split("BEGIN:VEVENT")[1:]:
        f = {}
        for line in block.splitlines():
            m = re.match(r"([A-Z-]+)(;[^:]*)?:(.*)", line)
            if m and m.group(1) not in f:
                f[m.group(1)] = m.group(3).replace("\\,", ",").replace("\\;", ";").replace("\\n", " ")
        loc = f.get("LOCATION", "")
        branch = next((n for k, n in BRANCHES.items() if k in loc), None)
        if not branch or SKIP_CATEGORIES.search(f.get("CATEGORIES", "")) or "DTSTART" not in f:
            continue
        if f.get("STATUS", "").upper() == "CANCELLED":
            continue
        at, all_day = _ical_time(f["DTSTART"])
        if not lo <= at <= hi:
            continue
        end_at = _ical_time(f["DTEND"])[0] if f.get("DTEND") else None
        out.append({
            "id": _id("aacpl", f.get("UID") or f.get("URL", "") + f["DTSTART"]), "title": _clean(f.get("SUMMARY"))[:200],
            "url": f.get("URL"), "start_at": at, "end_at": end_at, "all_day": all_day, "venue": branch,
            "town": "Severna Park" if "Severna" in branch else "Arnold" if "Broadneck" in branch else "Annapolis",
            "source": "Anne Arundel County Public Library", "near": 0 if "Annapolis Library" == branch else 1,
        })
    return out, f"ok, {len(out)} events"


def collect() -> tuple[list[dict], list[str], list[str]]:
    start = datetime.now(NY).replace(hour=0, minute=0, second=0, microsecond=0)
    end = start + timedelta(days=DAYS_AHEAD)
    events, report, ok = [], [], []
    jobs = [(n, lambda n=n, u=u: tribe(n, u, start, end)) for n, u in TRIBE] + [("County library", lambda: library(start, end))]
    for name, job in jobs:
        try:
            got, status = job()
        except Exception as ex:  # one calendar failing shouldn't stop the others
            got, status = [], f"error: {type(ex).__name__}"
        events += got
        report.append(f"{name}: {status}")
        if status.startswith("ok"):
            ok.append("Anne Arundel County Public Library" if name == "County library" else name)
    # The same event listed twice (same title, same start): keep one.
    seen, unique = set(), []
    for e in sorted(events, key=lambda e: (e["start_at"], -e["near"])):
        k = (re.sub(r"\W+", "", e["title"].lower())[:60], e["start_at"])
        if k not in seen:
            seen.add(k)
            unique.append(e)
    return unique, report, ok


COLUMNS = ["id", "title", "url", "start_at", "end_at", "all_day", "venue", "town", "source", "near", "fetched_at"]


def save(db, events: list[dict], ok_sources: list[str], now: int) -> None:
    per = 100 // len(COLUMNS)
    ph = "(" + ",".join("?" * len(COLUMNS)) + ")"
    for e in events:
        e["fetched_at"] = now
    for i in range(0, len(events), per):
        chunk = events[i:i + per]
        db.query(f"INSERT OR REPLACE INTO local_events ({','.join(COLUMNS)}) VALUES " + ",".join([ph] * len(chunk)),
                 [e[c] for e in chunk for c in COLUMNS])
    # Clear out past events, and future ones a calendar we just read no longer lists (cancelled or moved).
    db.query("DELETE FROM local_events WHERE start_at < ?", [now - 86400])
    for src in ok_sources:
        db.query("DELETE FROM local_events WHERE source = ? AND fetched_at < ? AND start_at > ?", [src, now - 600, now])

"""Anne Arundel County government for the Local tab: upcoming public meetings and bills before the County Council.

Read from the County Council's own pages on aacounty.org (plain web pages, no feed is offered):
  - the Council's meeting calendar (meetings, work sessions, budget hearings)
  - Current Legislation (bills and resolutions now before the Council, with their hearing dates)
Kept in D1 (civic_items) and refreshed with the local events every 3 hours. News about the county government comes
in through the ordinary feeds (see feeds.py, the "civic" box).
"""
from __future__ import annotations

import hashlib
import re
from datetime import datetime, timedelta
from urllib.parse import urljoin
from zoneinfo import ZoneInfo

import requests
from bs4 import BeautifulSoup

NY = ZoneInfo("America/New_York")
UA = "Mozilla/5.0 (compatible; BarnabaDailyBot/1.0; personal news reader)"
BASE = "https://www.aacounty.org"
MEETINGS_URL = f"{BASE}/county-council/meetings/meeting-calendar"
LEGISLATION_URL = f"{BASE}/node/963"  # "Current Legislation"; the county moves its page addresses now and then
LEGISLATION_PAGES = [LEGISLATION_URL, f"{BASE}/county-council/legislation", f"{BASE}/county-council/legislation/current-legislation"]
SOURCE = "Anne Arundel County Council"
DAYS_AHEAD = 45

MONTHS = "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?"
DATE_WORDS = re.compile(rf"\b({MONTHS})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?,?\s+(\d{{4}})\b", re.I)
DATE_SHORT = re.compile(rf"\b({MONTHS})\.?\s+(\d{{1,2}})\b(?!:)", re.I)  # "Dec 21" with no year
DATE_NUM = re.compile(r"\b(\d{1,2})/(\d{1,2})/(\d{4}|\d{2})\b")
TIME = re.compile(r"\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?", re.I)
BILL = re.compile(r"\b(Bill|Resolution)\s+(?:No\.?\s*)?(\d{1,3}\s*-\s*\d{2})\b", re.I)
STATUS = re.compile(r"\b(Passed|Failed|Withdrawn|Tabled|Vetoed|Pending|Defeated|Expired)\b", re.I)
MEETING_WORDS = re.compile(r"meeting|session|hearing|budget|council|town hall|forum", re.I)


def _id(kind: str, key: str) -> str:
    return hashlib.sha1(f"civic|{kind}|{key}".encode()).hexdigest()[:16]


def _clean(s: str | None) -> str:
    return re.sub(r"\s+", " ", s or "").strip()


def _date(text: str, near: datetime | None = None) -> datetime | None:
    """A date in the text. With near, a month and day with no year ("Dec 21") is taken as the one closest to near."""
    m = DATE_WORDS.search(text)
    if m:
        try:
            return datetime.strptime(f"{m.group(1)[:3].title()} {m.group(2)} {m.group(3)}", "%b %d %Y")
        except ValueError:
            pass
    m = DATE_NUM.search(text)
    if m:
        y = int(m.group(3))
        try:
            return datetime(y + 2000 if y < 100 else y, int(m.group(1)), int(m.group(2)))
        except ValueError:
            pass
    m = DATE_SHORT.search(text) if near else None
    if m:
        try:
            options = [datetime.strptime(f"{m.group(1)[:3].title()} {m.group(2)} {y}", "%b %d %Y") for y in (near.year - 1, near.year, near.year + 1)]
            return min(options, key=lambda d: abs(d - near.replace(tzinfo=None)))
        except ValueError:
            pass
    return None


def _time(text: str) -> tuple[int, int] | None:
    m = TIME.search(text)
    if not m:
        return None
    h = int(m.group(1)) % 12 + (12 if m.group(3).lower() == "p" else 0)
    return h, int(m.group(2) or 0)


def _page(url: str) -> tuple[BeautifulSoup | None, str]:
    r = requests.get(url, headers={"User-Agent": UA}, timeout=30)
    if r.status_code != 200:
        return None, f"HTTP {r.status_code}"
    soup = BeautifulSoup(r.text, "html.parser")
    for junk in soup.select("script, style, nav, header, footer, noscript"):
        junk.decompose()
    return soup, "ok"


def _rows(soup: BeautifulSoup):
    """The repeating rows of a list page (Drupal views rows, table rows, list items, articles), innermost first."""
    main = soup.find("main") or soup.find(id=re.compile("content", re.I)) or soup
    rows = main.select(".views-row, tbody tr, article, li, .card, .event")
    # Keep the innermost rows: a row that holds other rows is a wrapper, not an item.
    return [r for r in rows if not r.select_one(".views-row, tbody tr, article, li, .card, .event")] or [main]


def _hint(soup: BeautifulSoup | None) -> str:
    """When nothing was found, a short note on how the page is built, for the feed check."""
    if not soup:
        return ""
    main = soup.find("main") or soup
    classes = {}
    for el in main.find_all(class_=True):
        for c in el.get("class", []):
            classes[c] = classes.get(c, 0) + 1
    common = ", ".join(f"{c}×{n}" for c, n in sorted(classes.items(), key=lambda x: -x[1])[:12])
    return f" | classes: {common} | text: {_clean(main.get_text(' '))[:400]}"


def meetings(now: datetime) -> tuple[list[dict], str]:
    soup, status = _page(MEETINGS_URL)
    if not soup:
        return [], status
    lo, hi = now - timedelta(hours=3), now + timedelta(days=DAYS_AHEAD)
    out, seen = [], set()
    for row in _rows(soup):
        text = _clean(row.get_text(" "))
        day = _date(text, now)
        if not day or not MEETING_WORDS.search(text) or BILL.search(text):
            continue
        hm = _time(text)
        at = day.replace(hour=hm[0], minute=hm[1], tzinfo=NY) if hm else day.replace(tzinfo=NY)
        if not lo <= at <= hi:
            continue
        link = row.find("a", href=True)
        title = _clean((row.find(["h2", "h3", "h4"]) or link or row).get_text(" "))
        title = DATE_WORDS.sub("", TIME.sub("", title)).strip(" -–|,:") or "County Council meeting"
        title = re.sub(rf"\s*[-–]\s*(?:{MONTHS})\.?\s+\d{{1,2}}$", "", title, flags=re.I)  # "Meeting - December 21"
        key = (title.lower(), int(at.timestamp()))
        if key in seen:
            continue
        seen.add(key)
        place = "Arundel Center, Annapolis" if re.search(r"Arundel Center|Council Chambers", text, re.I) else None
        out.append({
            "id": _id("meeting", f"{title}|{at:%Y%m%d%H%M}"), "kind": "meeting", "title": title[:200],
            "url": urljoin(MEETINGS_URL, link["href"]) if link else MEETINGS_URL, "at": int(at.timestamp()),
            "all_day": 0 if hm else 1, "status": None, "detail": place,
        })
    out.sort(key=lambda x: x["at"])
    return out, f"ok, {len(out)} upcoming" + ("" if out else _hint(soup))


def _bill_blocks(soup: BeautifulSoup):
    """Each bill's own block on the page: from the text that names it, climb to the largest container that names no
    other bill (the page is built from paragraphs and columns, not a list)."""
    main = soup.find("main") or soup
    blocks, seen = [], set()
    for node in main.find_all(string=BILL):
        number = re.sub(r"\s+", "", BILL.search(node).group(2))
        el = node.parent
        while el.parent is not None and el.parent is not main:
            names = {re.sub(r"\s+", "", m.group(2)) for m in BILL.finditer(el.parent.get_text(" "))}
            if len(names) > 1:
                break
            el = el.parent
        if id(el) not in seen:
            seen.add(id(el))
            blocks.append(el)
    return blocks


def bills(now: datetime) -> tuple[list[dict], str]:
    soup, status, page = None, "", LEGISLATION_URL
    for page in LEGISLATION_PAGES:
        soup, status = _page(page)
        if soup and BILL.search(soup.get_text(" ")):
            break
    if not soup:
        return [], status
    out, seen = [], set()
    for row in _bill_blocks(soup):
        text = _clean(row.get_text(" "))
        m = BILL.search(text)
        number = m.group(1).title() + " " + re.sub(r"\s+", "", m.group(2))
        if number in seen:
            continue
        seen.add(number)
        # What the bill does: the text after its number, without dates, sponsors and the "hearing" line.
        about = text[m.end():]
        about = re.split(r"\b(?:Sponsor(?:ed)?(?: by)?|Introduced|Public Hearing|Hearing Date|Status)\b", about, maxsplit=1, flags=re.I)[0]
        about = re.sub(r"^(?:No\.?\s*)?[\s:–\-|]+", "", about).strip()
        hearing = None
        h = re.search(r"hearing[^.]{0,40}", text, re.I)
        if h:
            d = _date(text[h.start():h.start() + 60])
            hearing = int(d.replace(hour=19, tzinfo=NY).timestamp()) if d else None
        st = STATUS.search(text)
        about = STATUS.sub("", about)
        about = re.sub(r"\(?\bPDF\b\)?|\bDownload\b|\b\d+(?:\.\d+)?\s*[KM]B\b", " ", BILL.sub(" ", about), flags=re.I)
        about = _clean(about).strip(" -–|,:()")
        about = re.sub(r"^(?:AN ORDINANCE|A?\s*RESOLUTION)\s+(?:concerning:?\s*)?", "", about, flags=re.I)
        pdf = next((a for a in row.find_all("a", href=True) if a["href"].lower().endswith(".pdf")), None) or row.find("a", href=True)
        out.append({
            "id": _id("bill", number), "kind": "bill", "title": f"{number}: {about[:180]}" if about else number,
            "url": urljoin(page, pdf["href"]) if pdf else page, "at": hearing, "all_day": 0,
            "status": st.group(1).title() if st else None, "detail": None,
        })
    sample = BILL.search(_clean(soup.get_text(" ")))
    return out, f"ok, {len(out)} bills from {page}" + ("" if out else _hint(soup) + (
        f" | first bill: {_clean(soup.get_text(' '))[sample.start():sample.start() + 500]}" if sample else ""))


def collect() -> tuple[list[dict], list[str], list[str]]:
    now = datetime.now(NY)
    items, report, ok = [], [], []
    for kind, job in (("meeting", meetings), ("bill", bills)):
        try:
            got, status = job(now)
        except Exception as ex:  # one page failing shouldn't stop the other
            got, status = [], f"error: {type(ex).__name__}: {ex}"[:200]
        items += got
        report.append(f"Council {kind}s: {status}")
        if got:
            ok.append(kind)
    return items, report, ok


COLUMNS = ["id", "kind", "title", "url", "at", "all_day", "status", "detail", "fetched_at"]


def save(db, items: list[dict], ok_kinds: list[str], now: int) -> None:
    per = 100 // len(COLUMNS)
    ph = "(" + ",".join("?" * len(COLUMNS)) + ")"
    for x in items:
        x["fetched_at"] = now
    for i in range(0, len(items), per):
        chunk = items[i:i + per]
        db.query(f"INSERT OR REPLACE INTO civic_items ({','.join(COLUMNS)}) VALUES " + ",".join([ph] * len(chunk)),
                 [x[c] for x in chunk for c in COLUMNS])
    # A page we just read no longer lists it (meeting over or cancelled, bill voted on): clear it out.
    for kind in ok_kinds:
        db.query("DELETE FROM civic_items WHERE kind = ? AND fetched_at < ?", [kind, now - 600])
    db.query("DELETE FROM civic_items WHERE kind = 'meeting' AND at < ?", [now - 86400])

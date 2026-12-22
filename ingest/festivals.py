"""Upcoming beer, RTD, spirits, wine and food festivals in Maryland, DC and Delaware, for The Trade's Events page:
festivals the distributor could look at sponsoring. Also local events of any kind (town festivals and fairs, concerts,
music, film, art, cultural and gaming festivals) that are asking for sponsors, vendors or donations, beverage donations
above all. Runs once a day.

Where festivals are found:
  - Google News searches for festival announcements in MD, DC and DE (the last 30 days of news), one search per
    kind of festival and place, plus calls for sponsors and vendors
  - Trade and local stories the news job has already collected (for example Brewbound press releases)
  - Event calendars: Brewers Association of Maryland, Maryland Wineries Association
  - Eventbrite listings for beer, wine, spirits and food festivals in MD, DC and DE
  - Yearly festival lists: the Maryland Manual's food and ethnic festival lists (Maryland State Archives) and
    Festival Guides & Reviews' Maryland/DC and Delaware guides
The AI reads the news and the yearly lists and picks out the festivals: name, kind, dates, place, organizer,
and whether the listing mentions sponsors or vendors. It works only from the text it's given. Calendar and Eventbrite
events are already structured, so they're sorted by keyword without the AI. Each story is read once, and each list
only when it changes (remembered in D1).

  python ingest/festivals.py            find festivals and save them
  python ingest/festivals.py --dry-run  find festivals and print them, save nothing
"""
from __future__ import annotations

import hashlib
import html
import json
import os
import re
import sys
import threading
import time
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import feedparser
import requests

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ai import AIError, generate_json  # noqa: E402
from cloudflare import D1  # noqa: E402
from feeds import gnews  # noqa: E402
from ingest import UA, blocked, clean_text, domain  # noqa: E402
from tags import TAG_CLAUDE_MODEL, TAG_MODELS  # noqa: E402

# The fast models, with Google's newest light model second (an older one in TAG_MODELS is closed to new users).
FEST_MODELS = list(dict.fromkeys([TAG_MODELS[0], "gemini-3.5-flash-lite", *TAG_MODELS[1:]]))

DRY = "--dry-run" in sys.argv
NOW = int(time.time())
NY = ZoneInfo("America/New_York")
TODAY = datetime.now(NY).date()
HORIZON = TODAY + timedelta(days=550)  # about 18 months ahead: sponsorships are decided well in advance
HEADERS = {"User-Agent": UA}
BATCH = 25
MAX_CALLS = int(os.environ.get("FESTIVAL_MAX_CALLS", "12"))
AI_BUDGET = 12 * 60  # seconds: past this, what's left waits for tomorrow, so the job always finishes
STARTED = time.time()
DRINK_KINDS = ["beer", "rtd", "spirits", "wine", "food"]
LOCAL_KINDS = ["music", "arts", "film", "gaming", "cultural", "community"]
KINDS = DRINK_KINDS + LOCAL_KINDS
ASKS = re.compile(r"sponsor|vendor|exhibitor|donat|in-kind|beverage partner|underwrit", re.I)
STATES = {"MD", "DC", "DE"}

WHERE_MD = "(Maryland OR Baltimore OR Annapolis OR Frederick OR \"Ocean City\" OR \"Eastern Shore\" OR Columbia OR Hagerstown)"
WHERE_DE = "(Delaware OR Wilmington OR Rehoboth OR Lewes OR Dover OR Milford)"
WHERE_DC = "(\"Washington DC\" OR \"Washington, D.C.\" OR \"D.C.\")"
FEST = "(\"beer festival\" OR \"beer fest\" OR brewfest OR oktoberfest OR \"wine festival\" OR \"wine fest\" OR \"food festival\" " \
       "OR \"food and wine festival\" OR \"spirits festival\" OR \"cocktail festival\" OR \"whiskey festival\" OR \"bourbon festival\" " \
       "OR \"seafood festival\" OR \"crab festival\" OR \"food truck festival\" OR \"seltzer fest\")"
TYPES = {
    "beer": "(\"beer festival\" OR \"beer fest\" OR brewfest OR oktoberfest OR \"craft beer\" festival OR \"cider festival\")",
    "wine": "(\"wine festival\" OR \"wine fest\" OR \"wine and food festival\" OR \"food and wine festival\" OR \"wine stroll\")",
    "spirits": "(\"spirits festival\" OR \"cocktail festival\" OR \"whiskey festival\" OR \"bourbon festival\" OR \"spirits of maryland\" "
               "OR \"seltzer fest\" OR \"canned cocktail\" festival)",
    "food": "(\"food festival\" OR \"seafood festival\" OR \"crab festival\" OR \"oyster festival\" OR \"food truck festival\" "
            "OR \"bbq festival\" OR \"taste of\" festival OR \"restaurant week\")",
}
PLACES = {"Maryland": WHERE_MD, "DC": WHERE_DC, "Delaware": WHERE_DE}
# Local events of any kind, but only news that says they want sponsors, vendors or donations.
LOCAL_EVENTS = {
    "music and film": "(concert OR \"concert series\" OR \"music festival\" OR \"film festival\" OR \"jazz festival\" OR \"summer concerts\")",
    "art and culture": "(\"art festival\" OR \"arts festival\" OR \"cultural festival\" OR \"heritage festival\" OR \"irish festival\" "
                       "OR \"greek festival\" OR \"latino festival\" OR juneteenth OR \"pride festival\")",
    "town events": "(\"town festival\" OR \"street festival\" OR \"county fair\" OR \"block party\" OR \"fall festival\" "
                   "OR \"spring festival\" OR \"summer festival\" OR \"holiday festival\" OR \"community festival\")",
    "gaming": "(\"gaming convention\" OR \"gaming festival\" OR \"comic con\" OR esports OR \"game fest\" OR \"anime convention\")",
}
ASK_WORDS = "(sponsor OR sponsors OR sponsorship OR \"vendors wanted\" OR \"call for vendors\" OR \"vendor applications\" " \
            "OR donations OR \"in-kind\" OR \"beverage donation\")"
SEARCHES = [gnews(f"{q} {w}", "trade", f"News: {k} festivals, {p}", days=30) for k, q in TYPES.items() for p, w in PLACES.items()] + [
    gnews("festival (\"sponsorship opportunities\" OR \"become a sponsor\" OR \"vendors wanted\" OR \"vendor applications\" OR \"call for vendors\") "
          f"(beer OR wine OR spirits OR food) ({WHERE_MD[1:-1]} OR {WHERE_DE[1:-1]} OR {WHERE_DC[1:-1]})",
          "trade", "News: sponsor and vendor calls", days=30),
    gnews(f"festival (2027 OR \"next year\") (beer OR wine OR spirits OR food) ({WHERE_MD[1:-1]} OR {WHERE_DE[1:-1]} OR {WHERE_DC[1:-1]})",
          "trade", "News: festivals announced for next year", days=30),
] + [gnews(f"{q} {ASK_WORDS} {w}", "trade", f"News: {k} wanting sponsors, {p}", days=30)
     for k, q in LOCAL_EVENTS.items() for p, w in PLACES.items()]
CALENDARS = [
    ("Brewers Association of Maryland", "https://marylandbeer.org/wp-json/tribe/events/v1/events"),
    ("Maryland Wineries Association", "https://marylandwine.com/wp-json/tribe/events/v1/events"),
]
# Community calendars: only events whose listing asks for sponsors, vendors or donations are kept.
COMMUNITY_CALENDARS = [
    ("Eye On Annapolis", "https://www.eyeonannapolis.net/wp-json/tribe/events/v1/events"),
    ("Annapolis Maritime Museum", "https://www.amaritime.org/wp-json/tribe/events/v1/events"),
]
# Eventbrite search pages carry their events as structured data (schema.org Event), so no AI is needed.
# Eventbrite wants a city (a whole-state page answers 404).
EVENTBRITE = [f"https://www.eventbrite.com/d/{place}/{what}/" for place in ("md--baltimore", "md--annapolis", "md--frederick", "md--ocean-city",
                                                                            "dc--washington", "de--wilmington", "de--dover", "de--rehoboth-beach")
              for what in ("beer-festival", "wine-festival", "spirits-festival", "food-festival")]
# Yearly lists, read by the AI when the page changes. Only the lines about drinks or food are sent.
LISTS = [
    ("Maryland Manual", "https://msa.maryland.gov/msa/mdmanual/01glance/foods/html/foodfest.html", "food festivals in Maryland"),
    ("Maryland Manual", "https://msa.maryland.gov/msa/mdmanual/01glance/foods/html/ethnic.html", "ethnic festivals in Maryland"),
    ("Festival Guides & Reviews", "https://festivalguidesandreviews.com/maryland-washington-dc-festivals/", "festivals in Maryland and DC"),
    ("Festival Guides & Reviews", "https://festivalguidesandreviews.com/delaware-festivals/", "festivals in Delaware"),
]
LIST_WORDS = re.compile(r"beer|brew|ale\b|lager|cider|wine|vino|spirit|distill|whisk|bourbon|cocktail|seltzer|tasting|food|crab|oyster|"
                        r"seafood|bbq|barbe|chili|taste of|culinary|chef|restaurant|eats|feast|oktoberfest|"
                        r"^(january|february|march|april|may|june|july|august|september|october|november|december)\b", re.I)
FESTIVAL_WORDS = re.compile(r"\bfest\b|festival|\w+fest\b|brewfest|oktoberfest|beer week|wine week|showcase|expo|tasting event|"
                            r"food truck rally|crab feast|oyster", re.I)
KIND_WORDS = [
    ("beer", re.compile(r"beer|brew|ale\b|lager|ipa\b|oktoberfest|hops?\b|cider", re.I)),
    ("rtd", re.compile(r"\brtd\b|canned cocktail|hard seltzer|seltzer|ready[- ]to[- ]drink", re.I)),
    ("spirits", re.compile(r"spirit|distill|whiske?y|bourbon|vodka|gin\b|rum\b|tequila|mezcal|cocktail", re.I)),
    ("wine", re.compile(r"wine|winery|vineyard|vino|sangria", re.I)),
    ("food", re.compile(r"food|crab|oyster|seafood|bbq|barbecue|taco|chili|pizza|culinary|eats|taste of|chef", re.I)),
    ("music", re.compile(r"concert|music|jazz|blues|bluegrass|symphony|orchestra|band\b|live on the|amphitheat", re.I)),
    ("arts", re.compile(r"\bart\b|\barts\b|artist|artisan|craft fair|gallery|theat(er|re)|dance", re.I)),
    ("film", re.compile(r"\bfilm|movie|cinema|screening", re.I)),
    ("gaming", re.compile(r"gaming|esports|comic[- ]?con|board game|video game|tabletop|anime|cosplay", re.I)),
    ("cultural", re.compile(r"cultur|heritage|irish|celtic|greek|italian|latin|hispanic|juneteenth|pride\b|lunar new year|"
                            r"polish|german|caribbean|african|asian|diwali", re.I)),
    ("community", re.compile(r"town|county fair|\bfair\b|street festival|block party|parade|community|charity|fundraiser|"
                             r"5k\b|holiday market|first friday|homecoming|day festival", re.I)),
]

SYSTEM = (
    "You find festivals for a beer and beverage-alcohol distributor in Maryland, DC and Delaware that is looking for "
    "festivals to sponsor. Use ONLY what the text says; never guess dates, places or organizers. Return JSON only."
)
PROMPT = """Today is {today}. From the items below, list every UPCOMING event (after today) held in Maryland, Washington DC or
Delaware that is either:
  A. a festival or public tasting event featuring beer, RTDs (canned cocktails, hard seltzer), spirits, wine or food, or
  B. a local event of any other kind (town festival or fair, concert or concert series, music, film, art, cultural,
     heritage or gaming festival or convention, charity event) whose text says it is looking for sponsors, vendors or
     donations (beverage or in-kind donations especially).
Skip: events that already happened, events outside MD/DC/DE, private dinners, regular bar trivia or weekly specials,
type B events that don't ask for sponsors, vendors or donations, and items that don't name a specific event. If an item
mentions an event that happened but says when the next one is, use the next one.

For each festival return:
  "name": the festival's name (without the year or "annual"),
  "kinds": any of {kinds} that it features,
  "start": the first day as YYYY-MM-DD, or YYYY-MM if the text gives only the month (and the year must be clear),
  "end": the last day as YYYY-MM-DD for a festival over several days, otherwise "",
  "venue": the venue or park as written (or ""), "town": the town or city (or ""), "state": "MD", "DC" or "DE",
  "organizer": who runs it as written (or ""),
  "sponsors": true if the text says the event wants sponsors, vendors, exhibitors or donations, otherwise false,
  "asks": what it asks for in a few words from the text, for example "sponsors", "vendors", "beverage donations" (or ""),
  "summary": one short plain sentence on what the festival is (size, crowd, what's poured or served), from the text,
  "item": the number of the item it came from.
Leave out any festival whose date isn't in the text. Return {{"festivals": [...]}} (an empty list if none).

Items:
{items}"""


def _clean(s: str | None) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()


def tidy_name(name: str) -> str:
    """'13th Annual Historic Odessa Brewfest 2027' -> 'Historic Odessa Brewfest'."""
    n = re.sub(r"\s*\|.*$", "", _clean(name))  # 'Rum Fest | Washington, DC |'
    n = re.sub(r"[\s:–-]*\b(vendor|sponsor|exhibitor)s?\b.{0,20}\b(application|registration|sign[- ]?up|form|package)s?\b.*$", "", n, flags=re.I)
    n = re.sub(r"^(the\s+)?(\d+(st|nd|rd|th)\s+)?annual\s+", "", n, flags=re.I)
    n = re.sub(r"[\s,:–-]*\b(19|20)\d\d\b\s*$", "", n)
    n = re.sub(r"^(19|20)\d\d\s+", "", n)
    return n.strip(" -–:,") or _clean(name)


def fest_id(name: str, year: int) -> str:
    """Same festival, same year -> same id, however the name was written ('13th Annual Odessa Brewfest 2027')."""
    n = re.sub(r"\b(the|annual|\d+(st|nd|rd|th)|(19|20)\d\d)\b", " ", name.lower())
    n = re.sub(r"[^a-z0-9]+", "", n.replace("&", "and"))
    return hashlib.sha1(f"{n}|{year}".encode()).hexdigest()[:16]


def asks_of(text: str) -> str:
    """What a listing asks for, in a few words: 'sponsors, vendors, beverage donations'."""
    found = []
    if re.search(r"sponsor|underwrit", text, re.I):
        found.append("sponsors")
    if re.search(r"vendor|exhibitor", text, re.I):
        found.append("vendors")
    if re.search(r"(beverage|beer|wine|drink|water|soda)s? donat|donat\w* (of )?(beverage|beer|wine|drink)|in-kind", text, re.I):
        found.append("beverage or in-kind donations")
    elif re.search(r"donat", text, re.I):
        found.append("donations")
    return ", ".join(found)


def kinds_of(text: str) -> list[str]:
    return [k for k, rx in KIND_WORDS if rx.search(text)]


def parse_day(s: str) -> tuple[date | None, bool]:
    """'2027-05-08' -> (date, False); '2027-05' -> (first of the month, True)."""
    s = str(s or "").strip()
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
            return date.fromisoformat(s), False
        if re.fullmatch(r"\d{4}-\d{2}", s):
            return date.fromisoformat(s + "-01"), True
    except ValueError:
        pass
    return None, False


def capped(fn, *args, secs: int = 90):
    """Runs a source with a hard time limit: a site that answers slowly mustn't hold up the whole job."""
    box = {}

    def run():
        try:
            box["out"] = fn(*args)
        except Exception as ex:  # one source failing shouldn't stop the rest
            box["err"] = ex

    t = threading.Thread(target=run, daemon=True)
    t.start()
    t.join(secs)
    if t.is_alive():
        raise TimeoutError(f"no answer in {secs} seconds")
    if "err" in box:
        raise box["err"]
    return box["out"]


# ---------------------------------------------------------------- sources
def news_items() -> tuple[list[dict], list[str]]:
    items, report = [], []
    for feed in SEARCHES:
        try:
            r = requests.get(feed["url"], headers=HEADERS, timeout=30)
            if r.status_code != 200:
                report.append(f"{feed['name']}: HTTP {r.status_code}")
                continue
            parsed = feedparser.parse(r.content)
        except Exception as ex:
            report.append(f"{feed['name']}: error {type(ex).__name__}")
            continue
        n = 0
        for e in parsed.entries[:60]:
            link, title = (e.get("link") or "").strip(), clean_text(e.get("title") or "", 300)
            src = e.get("source") or {}
            source = src.get("title") or ""
            if not link or not title or blocked(link, src.get("href") or "", source=source):  # no Fox News
                continue
            if source and title.endswith(" - " + source):
                title = title[: -len(source) - 3].strip()
            items.append({"key": link, "url": link, "source": source or domain(link), "title": title,
                          "text": clean_text(e.get("summary") or "", 400), "published": e.get("published", "")})
            n += 1
        report.append(f"{feed['name']}: ok, {n} stories")
        time.sleep(1)
    return items, report


def stored_items(db: D1 | None) -> tuple[list[dict], str]:
    """Stories the news job already has (Brewbound and BevNET press releases, local news) that mention a festival."""
    if not db:
        return [], "Collected stories: skipped (dry run)"
    rows = db.query(
        "SELECT id, url, title, summary, source, published_at FROM stories WHERE tab IN ('trade', 'local') AND published_at > ? "
        "AND (title LIKE '%fest%' OR summary LIKE '%festival%' OR title LIKE '%tasting%' OR title LIKE '%concert%' "
        "OR summary LIKE '%sponsor%' OR summary LIKE '%donation%') ORDER BY published_at DESC LIMIT 300",
        [NOW - 45 * 86400])
    items = [{"key": r["url"], "url": r["url"], "source": r["source"] or domain(r["url"]), "title": r["title"],
              "text": (r["summary"] or "")[:400], "published": datetime.fromtimestamp(r["published_at"], NY).strftime("%b %d, %Y")}
             for r in rows if not blocked(r["url"], source=r["source"] or "")]
    return items, f"Collected stories: ok, {len(items)} mention a festival, concert or sponsors"


def calendar_festivals(name: str, url: str, search: str = "") -> tuple[list[dict], str]:
    """search: a word to look for (community calendars). Then any kind of event is kept if its listing asks for
    sponsors, vendors or donations; otherwise only drink and food festivals are."""
    out, page = [], 1
    params = {"start_date": TODAY.isoformat(), "end_date": HORIZON.isoformat(), "per_page": 50}
    if search:
        params["search"] = search
    while page <= 6:
        r = requests.get(url, params={**params, "page": page}, headers=HEADERS, timeout=30)
        if r.status_code == 404 and page > 1:
            break
        if r.status_code != 200:
            return out, f"HTTP {r.status_code}"
        j = r.json()
        for e in j.get("events", []):
            title = _clean(e.get("title"))
            cats = " ".join(_clean(c.get("name")) for c in e.get("categories") or [] if isinstance(c, dict))
            desc = _clean(e.get("description"))
            if not title or not (ASKS.search(desc) if search else FESTIVAL_WORDS.search(f"{title} {cats}")):
                continue
            v = e.get("venue") if isinstance(e.get("venue"), dict) else {}
            state = (_clean(v.get("stateprovince") or v.get("state") or "") or "MD").upper()
            state = {"MARYLAND": "MD", "DELAWARE": "DE", "DISTRICT OF COLUMBIA": "DC"}.get(state, state)
            if state not in STATES:
                continue
            start = date.fromisoformat(e["start_date"][:10])
            end = date.fromisoformat(e["end_date"][:10]) if e.get("end_date") else None
            text = f"{title} {cats} {desc}"
            kinds = kinds_of(text) or (["community"] if search else ["wine"] if "Wineries" in name else ["beer"])
            out.append({
                "name": tidy_name(title)[:160], "kinds": kinds,
                "start": start, "end": end if end and end > start else None, "approx": 0,
                "venue": _clean(v.get("venue"))[:120], "town": _clean(v.get("city"))[:60], "state": state,
                "organizer": _clean((e.get("organizer") or [{}])[0].get("organizer") if isinstance(e.get("organizer"), list) and e.get("organizer") else "") or name,
                "sponsors": bool(ASKS.search(desc)), "asks": asks_of(desc),
                "summary": (desc[:220].rsplit(" ", 1)[0] + "…") if len(desc) > 220 else desc,
                "url": e.get("url"), "source": name,
            })
        if page >= int(j.get("total_pages") or 1):
            break
        page += 1
    return out, f"ok, {len(out)} {'events asking for sponsors' if search else 'festivals'}"


def page_lines(raw: str) -> list[str]:
    raw = re.sub(r"(?is)<(script|style|nav|header|footer)[^>]*>.*?</\1>", " ", raw)
    raw = re.sub(r"(?i)<(br|/p|/li|/h\d|/tr|/div|/dt|/dd)[^>]*>", "\n", raw)
    return [x for x in (_clean(line) for line in raw.split("\n")) if x]


def yearly_list(source: str, url: str, what: str) -> tuple[dict | None, str]:
    r = requests.get(url, headers=HEADERS, timeout=40)
    if r.status_code != 200:
        return None, f"HTTP {r.status_code}"
    lines = [x for x in page_lines(r.text) if LIST_WORDS.search(x) and len(x) < 600]
    text = "\n".join(lines)[:24000]
    if not text:
        return None, "no festival lines found on the page"
    return {"key": f"list:{url}:" + hashlib.sha1(text.encode()).hexdigest()[:12], "url": url, "source": source,
            "title": f"{source}: a yearly list of {what} (by month; use only entries with a date or month and year)",
            "text": text, "published": ""}, f"ok, {len(lines)} lines about drinks or food"


def eventbrite(url: str) -> tuple[list[dict], str]:
    r = requests.get(url, headers={**HEADERS, "Accept-Language": "en-US"}, timeout=30)
    if r.status_code != 200:
        return [], f"HTTP {r.status_code}"
    events = []
    for block in re.findall(r'(?is)<script[^>]+application/ld\+json[^>]*>(.*?)</script>', r.text):
        try:
            data = json.loads(block)
        except ValueError:
            continue
        stack = data if isinstance(data, list) else [data]
        while stack:
            d = stack.pop()
            if not isinstance(d, dict):
                continue
            if isinstance(d.get("itemListElement"), list):
                stack += [x.get("item", x) if isinstance(x, dict) else x for x in d["itemListElement"]]
            if "Event" in str(d.get("@type", "")) and d.get("name") and d.get("startDate"):
                events.append(d)
    out = []
    for e in events:
        loc = e.get("location") if isinstance(e.get("location"), dict) else {}
        addr = loc.get("address") if isinstance(loc.get("address"), dict) else {}
        state = str(addr.get("addressRegion") or "").upper()
        state = {"MARYLAND": "MD", "DELAWARE": "DE", "DISTRICT OF COLUMBIA": "DC", "WASHINGTON DC": "DC"}.get(state, state)
        name, desc = _clean(e.get("name")), _clean(e.get("description"))
        if state not in STATES or not FESTIVAL_WORDS.search(name):
            continue
        try:
            start = date.fromisoformat(str(e["startDate"])[:10])
            end = date.fromisoformat(str(e.get("endDate") or "")[:10]) if e.get("endDate") else None
        except ValueError:
            continue
        if (end or start) < TODAY or start > HORIZON:
            continue
        kinds = kinds_of(f"{name} {desc}")
        if not kinds:
            continue
        org = e.get("organizer") if isinstance(e.get("organizer"), dict) else {}
        out.append({
            "name": tidy_name(name)[:160], "kinds": kinds, "start": start, "end": end if end and end > start else None, "approx": 0,
            "venue": _clean(loc.get("name"))[:120], "town": _clean(addr.get("addressLocality"))[:60], "state": state,
            "organizer": _clean(org.get("name"))[:120], "sponsors": bool(ASKS.search(f"{name} {desc}")), "asks": asks_of(f"{name} {desc}"),
            "summary": (desc[:220].rsplit(" ", 1)[0] + "…") if len(desc) > 220 else desc,
            "url": e.get("url") or url, "source": "Eventbrite",
        })
    return out, f"ok, {len(events)} events, {len(out)} festivals"


# ---------------------------------------------------------------- the AI
def read_items(items: list[dict], calls_left: int) -> tuple[list[dict], set[str], list[str]]:
    """Asks the AI for the festivals in the items. Returns (festivals, keys read, report lines)."""
    found, done, report = [], set(), []
    batches = [items[i:i + BATCH] for i in range(0, len(items), BATCH)]
    for n_batch, batch in enumerate(batches[:calls_left]):
        if time.time() - STARTED > AI_BUDGET:
            report.append(f"AI: out of time; {len(batches) - n_batch} batches left for tomorrow")
            return found, done, report
        listing = "\n\n".join(f"[{n}] {it['title']} ({it['source']}{', ' + it['published'] if it['published'] else ''})\n{it['text']}"
                              for n, it in enumerate(batch, 1))
        try:
            data, used = capped(lambda: generate_json(SYSTEM, PROMPT.format(today=TODAY.isoformat(), kinds=json.dumps(KINDS), items=listing),
                                                      models=FEST_MODELS, tries=2, claude_model=TAG_CLAUDE_MODEL), secs=240)
        except (AIError, TimeoutError) as ex:
            report.append(f"AI: couldn't read a batch ({str(ex)[:150]}); it's tried again tomorrow")
            print(report[-1], flush=True)
            continue
        n = 0
        for f in data.get("festivals") or []:
            fest = to_festival(f, batch)
            if fest:
                found.append(fest)
                n += 1
        done.update(it["key"] for it in batch)
        report.append(f"AI ({used}): {len(batch)} items -> {n} festivals")
        print(report[-1], flush=True)
    if len(batches) > calls_left > 0:
        report.append(f"AI: {len(batches) - calls_left} batches left for tomorrow")
    return found, done, report


def to_festival(f: dict, batch: list[dict]) -> dict | None:
    if not isinstance(f, dict):
        return None
    name = tidy_name(str(f.get("name") or ""))[:160]
    state = str(f.get("state") or "").upper().replace(".", "")
    start, approx = parse_day(f.get("start"))
    end, _ = parse_day(f.get("end"))
    if not name or state not in STATES or not start:
        return None
    last = end if end and end > start else start
    if approx:  # month only: keep it through the end of that month
        last = (start.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    if last < TODAY or start > HORIZON:
        return None
    try:
        src = batch[int(f.get("item")) - 1]
    except (TypeError, ValueError, IndexError):
        src = batch[0]
    kinds = [k for k in (f.get("kinds") or []) if k in KINDS] or kinds_of(f"{name} {f.get('summary', '')}")
    if not kinds or (not set(kinds) & set(DRINK_KINDS) and not f.get("sponsors")):
        return None  # a local event is only listed when it asks for sponsors, vendors or donations
    return {
        "name": name, "kinds": kinds, "start": start, "end": end if end and end > start and not approx else None, "approx": 1 if approx else 0,
        "venue": _clean(str(f.get("venue") or ""))[:120], "town": _clean(str(f.get("town") or ""))[:60], "state": state,
        "organizer": _clean(str(f.get("organizer") or ""))[:120], "sponsors": bool(f.get("sponsors")),
        "asks": _clean(str(f.get("asks") or ""))[:120] if f.get("sponsors") else "",
        "summary": _clean(str(f.get("summary") or ""))[:300], "url": src["url"], "source": src["source"],
    }


# ---------------------------------------------------------------- save
COLUMNS = ["id", "name", "kinds", "start_date", "end_date", "approx", "venue", "town", "state", "organizer", "sponsors", "asks",
           "summary", "url", "source", "first_seen", "fetched_at"]


def row(f: dict) -> dict:
    return {"id": fest_id(f["name"], f["start"].year), "name": f["name"], "kinds": ",".join(f["kinds"]),
            "start_date": f["start"].isoformat(), "end_date": f["end"].isoformat() if f["end"] else None, "approx": f["approx"],
            "venue": f["venue"] or None, "town": f["town"] or None, "state": f["state"], "organizer": f["organizer"] or None,
            "sponsors": 1 if f["sponsors"] else 0, "asks": f.get("asks") or None, "summary": f["summary"] or None, "url": f["url"], "source": f["source"],
            "first_seen": NOW, "fetched_at": NOW}


def merge(fests: list[dict]) -> list[dict]:
    """One row per festival: exact dates beat month-only ones; details found anywhere are kept."""
    out: dict[str, dict] = {}
    for f in fests:
        r = row(f)
        cur = out.get(r["id"])
        if not cur:
            out[r["id"]] = r
            continue
        combine(cur, r)
    return fold(list(out.values()))


STOP = {"the", "annual", "festival", "festivals", "fest", "and", "of", "at", "a", "in", "on", "s", "day", "days", "edition", "official",
        "week", "weeks"}


def _tokens(r: dict) -> set[str]:
    town = set(re.findall(r"[a-z0-9]+", (r.get("town") or "").lower()))
    words = re.findall(r"[a-z0-9]+", r["name"].lower().replace("&", " and ").replace("’", "'").replace("'s", ""))
    return {w for w in words if w not in STOP and w not in town and not re.fullmatch(r"(19|20)\d\d|\d+(st|nd|rd|th)", w)}


def same_festival(a: dict, b: dict) -> bool:
    """The same festival found under two names ('Ice & Oyster Fest' and 'Cambridge Ice and Oyster Fest')."""
    if a["state"] != b["state"]:
        return False
    da, db_ = date.fromisoformat(a["start_date"]), date.fromisoformat(b["start_date"])
    if a.get("approx") or b.get("approx"):
        if (da.year, da.month) != (db_.year, db_.month):
            return False
    elif abs((da - db_).days) > 7:
        return False
    ta, tb = _tokens(a), _tokens(b)
    if not ta or not tb:
        return False
    ta_town, tb_town = (a.get("town") or "").lower(), (b.get("town") or "").lower()
    overlap = len(ta & tb) / len(ta | tb)
    if ta_town and tb_town and ta_town != tb_town:
        return overlap >= 0.8  # different towns: only when the names are nearly the same
    return overlap >= 0.5 or (ta_town == tb_town != "" and (ta <= tb or tb <= ta))


def combine(cur: dict, r: dict) -> None:
    if r["approx"] < cur["approx"]:
        cur.update({k: r[k] for k in ("start_date", "end_date", "approx", "url", "source")})
    for k in ("venue", "town", "organizer", "summary", "asks"):
        cur[k] = cur[k] or r[k]
    cur["sponsors"] = max(cur["sponsors"], r["sponsors"])
    cur["kinds"] = ",".join(dict.fromkeys((cur["kinds"] + "," + r["kinds"]).strip(",").split(",")))


def fold(rows: list[dict]) -> list[dict]:
    """Merges rows that are the same festival under different names; the one with an exact date leads."""
    kept: list[dict] = []
    for r in sorted(rows, key=lambda r: (r["approx"], r["start_date"])):
        match = next((k for k in kept if same_festival(k, r)), None)
        if match:
            combine(match, r)
        else:
            kept.append(r)
    return kept


def match_saved(db: D1, rows: list[dict]) -> list[str]:
    """Gives each new row the id of a saved festival it duplicates, and clears saved duplicates of each other
    (keeping the one Chris has marked or written notes on). Returns report lines."""
    saved = db.query("SELECT id, name, start_date, approx, town, state, status, notes, first_seen FROM festivals "
                     "WHERE COALESCE(end_date, start_date) >= ?", [(TODAY - timedelta(days=1)).isoformat()])
    saved.sort(key=lambda r: (0 if (r["status"] or r["notes"]) else 1, r["approx"], r["first_seen"] or 0))
    keep, drop = [], []
    for r in saved:
        if any(same_festival(k, r) for k in keep) and not (r["status"] or r["notes"]):
            drop.append(r["id"])
        else:
            keep.append(r)
    for i in range(0, len(drop), 90):
        part = drop[i:i + 90]
        db.query(f"DELETE FROM festivals WHERE id IN ({','.join('?' * len(part))})", part)
    moved = 0
    for r in rows:
        k = next((k for k in keep if k["id"] != r["id"] and same_festival(k, r)), None)
        if k:
            r["id"], moved = k["id"], moved + 1
    # Two new rows can now share an id: fold them into one before saving.
    out: dict[str, dict] = {}
    for r in rows:
        if r["id"] in out:
            combine(out[r["id"]], r)
        else:
            out[r["id"]] = r
    rows[:] = list(out.values())
    return [f"Duplicates: {len(drop)} saved duplicates cleared, {moved} found again under another name"]


def save(db: D1, rows: list[dict]) -> None:
    per = 100 // len(COLUMNS)
    ph = "(" + ",".join("?" * len(COLUMNS)) + ")"
    # A festival found again keeps Chris's status and notes, and when it was first seen.
    upsert = (" ON CONFLICT(id) DO UPDATE SET"
              " start_date = CASE WHEN excluded.approx <= festivals.approx THEN excluded.start_date ELSE festivals.start_date END,"
              " end_date = CASE WHEN excluded.approx <= festivals.approx THEN excluded.end_date ELSE festivals.end_date END,"
              " approx = MIN(excluded.approx, festivals.approx),"
              " kinds = CASE WHEN length(excluded.kinds) > length(COALESCE(festivals.kinds, '')) THEN excluded.kinds ELSE festivals.kinds END,"
              " venue = COALESCE(festivals.venue, excluded.venue), town = COALESCE(festivals.town, excluded.town),"
              " organizer = COALESCE(festivals.organizer, excluded.organizer), asks = COALESCE(excluded.asks, festivals.asks), summary = COALESCE(festivals.summary, excluded.summary),"
              " sponsors = MAX(festivals.sponsors, excluded.sponsors), fetched_at = excluded.fetched_at")
    for i in range(0, len(rows), per):
        chunk = rows[i:i + per]
        db.query(f"INSERT INTO festivals ({','.join(COLUMNS)}) VALUES " + ",".join([ph] * len(chunk)) + upsert,
                 [r[c] for r in chunk for c in COLUMNS])
    # Festivals that ended more than a month ago are cleared out.
    db.query("DELETE FROM festivals WHERE COALESCE(end_date, start_date) < ?", [(TODAY - timedelta(days=30)).isoformat()])


def main():
    db = None if DRY else D1()
    read: list[str] = []
    if db:
        rows = db.query("SELECT value FROM settings WHERE key = 'festivals_read'")
        read = json.loads(rows[0]["value"]) if rows else []
    seen = set(read)
    report, fests = [], []

    def note(line: str) -> None:
        report.append(line)
        print(line, flush=True)

    for name, url in CALENDARS:
        try:
            got, status = capped(calendar_festivals, name, url)
        except Exception as ex:  # one source failing shouldn't stop the rest
            got, status = [], f"error: {type(ex).__name__}"
        fests += got
        note(f"{name}: {status}")
    for name, url in COMMUNITY_CALENDARS:
        for word in ("sponsor", "vendor", "donation"):
            try:
                got, status = capped(calendar_festivals, name, url, word, secs=60)
            except Exception as ex:
                got, status = [], f"error: {type(ex).__name__}"
            fests += got
            note(f"{name} (listings mentioning '{word}'): {status}")
    for url in EVENTBRITE:
        try:
            got, status = capped(eventbrite, url, secs=45)
        except Exception as ex:
            got, status = [], f"error: {type(ex).__name__}"
        fests += got
        note(f"Eventbrite {url.split('/d/')[1].rstrip('/')}: {status}")
        time.sleep(1)

    try:
        news, lines = capped(news_items, secs=240)
    except TimeoutError as ex:
        news, lines = [], [f"News searches: {ex}"]
    for x in lines:
        note(x)
    stored, line = stored_items(db)
    note(line)
    items, keys = [], set()
    for it in news + stored:
        if it["key"] not in seen and it["key"] not in keys:
            keys.add(it["key"])
            items.append(it)

    lists = []
    for source, url, what in LISTS:
        try:
            got, status = capped(yearly_list, source, url, what, secs=60)
        except Exception as ex:
            got, status = None, f"error: {type(ex).__name__}"
        if got and got["key"] in seen:
            status += " (unchanged, already read)"
        elif got:
            lists.append(got)
        note(f"{source} ({what}): {status}")

    calls = MAX_CALLS
    for lst in lists:  # long lists: one AI call each, and only when the page changes
        got, done, lines = read_items([lst], 1)
        fests += got
        read += list(done)
        for x in lines:
            report.append(f"{lst['source']}: {x}")
        calls -= 1
    got, done, lines = read_items(items, max(calls, 2))
    fests += got
    read += [k for k in done if k not in seen]
    report += lines

    rows = merge(fests)
    rows.sort(key=lambda r: r["start_date"])
    report.append(f"Festivals found: {len(rows)}")
    for r in rows:
        report.append(f"  {r['start_date']}{'~' if r['approx'] else ''} {r['name']} · {r['town'] or '?'}, {r['state']} · {r['kinds']}"
                      f"{' · sponsors' if r['sponsors'] else ''} ({r['source']})")
    if db:
        if rows:
            report += match_saved(db, rows)
            save(db, rows)
        db.query("INSERT OR REPLACE INTO settings (key, value) VALUES ('festivals_read', ?)", [json.dumps(read[-2000:])])
    print("\n".join(report))
    summary = "%0A".join(x.replace("%", "%25") for x in report[:90])
    print(f"::notice title=Festivals ({len(rows)} found{', dry run' if DRY else ''})::{summary}")


if __name__ == "__main__":
    main()

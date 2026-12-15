"""One-off: try candidate sources and report what each returns (status, items, newest date, sample titles)."""
import json, re, sys, time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote_plus
import feedparser, requests

UA = "Mozilla/5.0 (compatible; BarnabaDailyBot/1.0; personal news reader)"
GN = "hl=en-US&gl=US&ceid=US:en"
def gn(q, days=7): return f"https://news.google.com/rss/search?q={quote_plus(q + f' when:{days}d')}&{GN}"

C = {
 "local": [
  ("Eye On Annapolis", "https://www.eyeonannapolis.net/feed/"),
  ("Patch Severna Park", "https://patch.com/feeds/aol/maryland/severnapark"),
  ("Patch Annapolis", "https://patch.com/feeds/aol/maryland/annapolis"),
  ("Patch Arnold", "https://patch.com/feeds/aol/maryland/arnold"),
  ("Patch Pasadena", "https://patch.com/feeds/aol/maryland/pasadena"),
  ("Patch Odenton", "https://patch.com/feeds/aol/maryland/odenton"),
  ("Patch Baltimore", "https://patch.com/feeds/aol/maryland/baltimore"),
  ("Severna Park Voice", "https://severnaparkvoice.com/feed/"),
  ("Capital Gazette", "https://www.capitalgazette.com/feed/"),
  ("Baltimore Sun", "https://www.baltimoresun.com/feed/"),
  ("Baltimore Banner", "https://www.thebanner.com/arc/outboundfeeds/rss/?outputType=xml"),
  ("WBAL-TV", "https://www.wbaltv.com/topstories-rss"),
  ("WJZ", "https://www.cbsnews.com/baltimore/latest/rss/main"),
  ("WMAR", "https://www.wmar2news.com/index.rss"),
  ("Maryland Matters", "https://marylandmatters.org/feed/"),
  ("Bay Journal", "https://www.bayjournal.com/search/?f=rss&t=article&l=25&s=start_time&sd=desc"),
  ("Chesapeake Bay Magazine", "https://chesapeakebaymagazine.com/feed/"),
  ("Annapolis city news", "https://www.annapolis.gov/RSSFeed.aspx?ModID=1&CID=All-newsflash.xml"),
  ("AA County news", "https://www.aacounty.org/rss.xml"),
  ("Baltimore Fishbowl", "https://baltimorefishbowl.com/feed/"),
  ("Baltimore Business Journal", "https://feeds.bizjournals.com/bizj_baltimore"),
  ("GN Severna Park", gn('"Severna Park"')),
  ("GN Arnold MD", gn('"Arnold, Md" OR "Arnold, Maryland" OR "Arnold MD"')),
  ("GN Millersville", gn('Millersville Maryland OR "Millersville, Md"')),
  ("GN Pasadena MD", gn('"Pasadena, Md" OR "Pasadena, Maryland"')),
  ("GN AACPS", gn('AACPS OR "Anne Arundel County Public Schools"')),
  ("GN Benfield", gn('"Benfield Elementary" OR "Severna Park Middle" OR "Severna Park High"', 30)),
  ("GN AA County Council", gn('"Anne Arundel County Council" OR "County Executive Pittman"')),
  ("GN AA police", gn('"Anne Arundel County police"')),
  ("GN Ritchie Hwy", gn('"Ritchie Highway" OR "Route 2" Anne Arundel OR "Route 50" Annapolis closure', 7)),
 ],
 "events": [
  ("Annapolis city calendar", "https://www.annapolis.gov/RSSFeed.aspx?ModID=58&CID=All-calendar.xml"),
  ("Eye On Annapolis events", "https://www.eyeonannapolis.net/wp-json/tribe/events/v1/events?per_page=20"),
  ("Severna Park Voice events", "https://severnaparkvoice.com/wp-json/tribe/events/v1/events?per_page=20"),
  ("Visit Annapolis events rss", "https://www.visitannapolis.org/event/rss/"),
  ("Visit Annapolis events rss2", "https://www.visitannapolis.org/events/rss/"),
  ("Maryland Hall events", "https://www.marylandhall.org/wp-json/tribe/events/v1/events?per_page=20"),
  ("AACPL events (BiblioEvents)", "https://gateway.bibliocommons.com/v2/libraries/aacpl/events?limit=20"),
  ("AACPL events ical", "https://www.aacpl.net/events/feed/ical"),
  ("Downtown Annapolis events", "https://www.downtownannapolispartnership.org/wp-json/tribe/events/v1/events?per_page=20"),
  ("Annapolis Maritime Museum", "https://www.amaritime.org/wp-json/tribe/events/v1/events?per_page=20"),
  ("Quiet Waters Park (AACo)", "https://www.aacounty.org/calendar/rss.xml"),
  ("Chesapeake Bay Mag events", "https://chesapeakebaymagazine.com/wp-json/tribe/events/v1/events?per_page=20"),
  ("Patch Severna Park calendar", "https://patch.com/maryland/severnapark/calendar"),
  ("Baltimore Fishbowl events", "https://baltimorefishbowl.com/wp-json/tribe/events/v1/events?per_page=20"),
 ],
 "sports-intel": [
  ("RotoWire NFL", "https://www.rotowire.com/rss/news.php?sport=NFL"),
  ("RotoWire MLB", "https://www.rotowire.com/rss/news.php?sport=MLB"),
  ("FTN", "https://ftnfantasy.com/feed"),
  ("VSiN", "https://vsin.com/feed/"),
  ("Action Network", "https://www.actionnetwork.com/rss"),
  ("Unexpected Points", "https://www.unexpectedpoints.com/feed"),
  ("Open Source Football", "https://www.opensourcefootball.com/index.xml"),
  ("FanGraphs", "https://blogs.fangraphs.com/feed/"),
  ("The Athletic NFL", "https://theathletic.com/rss/nfl/"),
  ("nflverse data releases", "https://github.com/nflverse/nflverse-data/releases.atom"),
  ("Sloan Sports conf", gn('"sports analytics"', 14)),
  ("GN depth chart", gn('"depth chart" NFL OR Ravens OR Orioles', 3)),
  ("GN coordinator", gn('"offensive coordinator" OR "defensive coordinator" hired OR fired OR scheme', 3)),
  ("GN line movement", gn('"line movement" OR "sharp money" OR "odds shift"', 3)),
  ("GN injury report Ravens", gn('Ravens injury report OR inactives', 3)),
  ("GN rest fatigue", gn('"short week" OR "back-to-back" fatigue OR "rest advantage"', 7)),
  ("GN sports dataset", gn('sports dataset released OR "open data" sports analytics', 30)),
 ],
 "sports-biz": [
  ("Sportico", "https://www.sportico.com/feed/"),
  ("Front Office Sports", "https://frontofficesports.com/feed/"),
  ("Boardroom", "https://boardroom.tv/feed/"),
  ("Extra Points", "https://www.extrapointsmb.com/feed"),
  ("Business of College Sports", "https://businessofcollegesports.com/feed/"),
  ("SBJ", "https://www.sportsbusinessjournal.com/RSS/Daily.aspx"),
  ("TeamWork Online", "https://www.teamworkonline.com/jobs-in-sports.rss"),
  ("GN franchise valuation", gn('franchise valuation OR "team valuation" OR "most valuable teams"', 14)),
  ("GN media rights", gn('"media rights" OR "broadcast rights" sports deal', 7)),
  ("GN sports tech startup", gn('"sports tech" OR "sports technology" startup raises OR funding', 14)),
  ("GN NIL", gn('NIL collective OR "revenue sharing" college athletes', 7)),
  ("GN apparel", gn('"Under Armour" OR Nike OR Adidas innovation OR "sports equipment"', 7)),
  ("GN sports careers", gn('"sports industry" jobs OR careers OR hiring', 14)),
 ],
 "film": [
  ("Variety film", "https://variety.com/v/film/feed/"),
  ("THR movies", "https://www.hollywoodreporter.com/c/movies/feed/"),
  ("Collider", "https://collider.com/feed/"),
  ("Filmmaker Magazine", "https://filmmakermagazine.com/feed/"),
  ("No Film School", "https://nofilmschool.com/rss.xml"),
  ("Gold Derby", "https://www.goldderby.com/feed/"),
  ("Screen Daily", "https://www.screendaily.com/full-rss"),
  ("GN official trailer", gn('"official trailer"', 3)),
  ("GN release date", gn('movie "release date" moved OR delayed OR "pushed back" OR "new date"', 7)),
 ],
 "realestate": [
  ("Freddie Mac PMMS csv", "https://www.freddiemac.com/pmms/docs/PMMS_history.csv"),
  ("Redfin zip tracker", "https://redfin-public-data.s3.us-west-2.amazonaws.com/redfin_market_tracker/zip_code_market_tracker.tsv000.gz"),
  ("Redfin city tracker", "https://redfin-public-data.s3.us-west-2.amazonaws.com/redfin_market_tracker/city_market_tracker.tsv000.gz"),
  ("Zillow ZHVI zip", "https://files.zillowstatic.com/research/public_csvs/zhvi/Zip_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv"),
  ("Zillow ZORI zip", "https://files.zillowstatic.com/research/public_csvs/zori/Zip_zori_uc_sfrcondomfr_sm_month.csv"),
  ("GN AA real estate", gn('"Anne Arundel" real estate OR "home sales" OR "housing market"', 14)),
  ("GN AACPS boundary", gn('AACPS redistricting OR "school boundary" Anne Arundel', 60)),
 ],
}

def when(e):
    for k in ("published_parsed", "updated_parsed"):
        t = e.get(k)
        if t: return time.strftime("%Y-%m-%d", t)
    return "?"

def probe(item):
    group, (name, url) = item
    big = group == "realestate" and not url.startswith("https://news.google")
    try:
        if big:
            r = requests.head(url, headers={"User-Agent": UA}, timeout=30, allow_redirects=True)
            size = int(r.headers.get("content-length", 0))
            g = requests.get(url, headers={"User-Agent": UA, "Range": "bytes=0-600"}, timeout=30)
            return f"[{group}] {name}: HTTP {r.status_code} {size/1e6:.1f} MB modified {r.headers.get('last-modified','?')} | head: {g.content[:300]!r}"
        r = requests.get(url, headers={"User-Agent": UA, "Accept": "*/*"}, timeout=30)
        ct = r.headers.get("content-type", "")
        body = r.content
        if "json" in ct or body[:1] in (b"{", b"["):
            try:
                j = r.json()
            except Exception:
                return f"[{group}] {name}: HTTP {r.status_code} bad json {body[:120]!r}"
            ev = j.get("events") if isinstance(j, dict) else None
            if isinstance(ev, list):
                s = [f"{e.get('start_date') or e.get('start') or e.get('definition',{}).get('start')} {str(e.get('title') or e.get('definition',{}).get('title'))[:60]}" for e in ev[:4]]
                return f"[{group}] {name}: HTTP {r.status_code} json events={len(ev)} | {s}"
            return f"[{group}] {name}: HTTP {r.status_code} json keys={list(j)[:8] if isinstance(j, dict) else type(j).__name__} {json.dumps(j)[:300]}"
        if b"BEGIN:VCALENDAR" in body[:500]:
            ev = body.count(b"BEGIN:VEVENT")
            starts = re.findall(rb"DTSTART[^:]*:(\d{8})", body)[:4]
            sums = re.findall(rb"SUMMARY:([^\r\n]+)", body)[:4]
            return f"[{group}] {name}: HTTP {r.status_code} ical events={ev} | {starts} {sums}"
        f = feedparser.parse(body)
        if f.entries:
            dates = sorted((when(e) for e in f.entries), reverse=True)
            titles = [e.get("title", "")[:70] for e in f.entries[:4]]
            return f"[{group}] {name}: HTTP {r.status_code} items={len(f.entries)} newest={dates[0]} | {titles}"
        return f"[{group}] {name}: HTTP {r.status_code} {ct} {len(body)}B no items | {body[:160]!r}"
    except Exception as ex:
        return f"[{group}] {name}: ERROR {type(ex).__name__} {str(ex)[:150]}"

items = [(g, c) for g, cs in C.items() for c in cs]
with ThreadPoolExecutor(max_workers=10) as pool:
    for line in pool.map(probe, items):
        print(line)

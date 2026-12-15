"""One-off: look inside the event sources (dates, places, links)."""
import json, re, requests, feedparser
UA = "Mozilla/5.0 (compatible; BarnabaDailyBot/1.0; personal news reader)"
def get(u): return requests.get(u, headers={"User-Agent": UA}, timeout=40)

r = get("https://www.visitannapolis.org/event/rss/")
print("VISIT ANNAPOLIS raw head:", r.text[:1800].replace("\n", " "))
f = feedparser.parse(r.content)
for e in f.entries[:3]: print("VA entry keys", list(e.keys()), {k: str(e.get(k))[:200] for k in ("title", "link", "published", "summary")})

r = get("https://www.annapolis.gov/RSSFeed.aspx?ModID=58&CID=All-calendar.xml")
print("ANNAPOLIS CAL raw head:", r.text[:2200].replace("\n", " "))

r = get("https://www.aacpl.net/events/feed/ical")
t = r.text
ev = t.split("BEGIN:VEVENT")[1:]
print("AACPL events", len(ev))
locs = {}
for e in ev:
    m = re.search(r"\nLOCATION:([^\r\n]*)", e)
    k = (m.group(1) if m else "?")[:40]
    locs[k] = locs.get(k, 0) + 1
print("AACPL locations", sorted(locs.items(), key=lambda x: -x[1])[:25])
print("AACPL sample", ev[5][:900].replace("\r\n", " | "))
print("AACPL sample2", [e for e in ev if "Severna" in e][:1][0][:900].replace("\r\n", " | ") if any("Severna" in e for e in ev) else "none")
starts = sorted(re.findall(r"DTSTART[^:]*:(\d{8})", t))
print("AACPL date range", starts[0], starts[-1])

r = get("https://www.eyeonannapolis.net/wp-json/tribe/events/v1/events?per_page=3")
e = r.json()["events"][0]
print("EOA event", json.dumps({k: e.get(k) for k in ("title", "url", "start_date", "end_date", "all_day", "timezone", "cost", "categories")})[:900], json.dumps(e.get("venue"))[:400])
print("EOA total", r.json().get("total"), r.json().get("total_pages"))

"""New Openings from liquor license notices. Runs daily before the briefing.

Reads the newest hearing notices from:
  - DC ABCA: weekly "Roll Call Hearings Calendar" (first hearing for new license applications)
  - Howard County, MD: Alcoholic Beverage Hearing Board agendas
The AI picks out new and transferred licenses, skips chains, and lists venue, location and licensee.
Each notice is read once (remembered in D1); a notice the AI couldn't read is retried the next day.

  python ingest/openings.py            read new notices and save the openings
  python ingest/openings.py --dry-run  read the newest notices and print what it finds, save nothing
"""
from __future__ import annotations

import html
import io
import json
import os
import re
import sys
import time
from datetime import datetime
from urllib.parse import urljoin

import requests
from pypdf import PdfReader

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ai import AIError, generate_json  # noqa: E402
from cloudflare import D1  # noqa: E402
from ingest import UA, story_id, title_key  # noqa: E402

DRY = "--dry-run" in sys.argv
NOW = int(time.time())
HEADERS = {"User-Agent": UA}

SOURCES = [
    {
        "name": "DC ABCA",
        "region": "Washington, DC",
        "page": "https://abca.dc.gov/service/board-meeting-agendas",
        "match": re.compile(r"roll call", re.I),
        "keep": 2,
    },
    {
        "name": "Howard County Liquor Board",
        "region": "Howard County, MD",
        "page": "https://cc.howardcountymd.gov/liquor-license/alcoholic-beverage-hearing-board-agendas-and-minutes",
        "match": re.compile(r"agenda", re.I),  # agendas, not minutes
        "keep": 2,
    },
]

SYSTEM = (
    "You read liquor license hearing notices for a beer and beverage-alcohol distributor in Maryland, DC and Delaware. "
    "Use ONLY what the notice says; never guess or add details. Return JSON only."
)
PROMPT = """From this {region} liquor license notice, list every NEW license application and every TRANSFER of a license
(to a new owner or a new location). Skip renewals, substantial changes, hours changes, endorsements, fines and other matters.
Skip national or regional chains (for example big restaurant chains, chain grocery or convenience stores); keep independent
places, including small local groups.

For each one return:
  "venue": the trade name (the "t/a" name), "licensee": the company and any people named,
  "address": the street address as written, "area": the neighborhood, ANC or city as written (or ""),
  "kind": the type of place in plain words (restaurant, tavern, bar, brewery, package store, hotel, ...),
  "license": the license class as written, "action": "New" or "Transfer",
  "hearing": the hearing date as written (or ""), "details": one short plain sentence with any useful details given
  (seats, size, from-whom for a transfer), or "".

Return {{"items": [...]}} (an empty list if there are none).

Notice ({source}, {label}):
{text}"""


def links(source: dict) -> list[tuple[str, str]]:
    """Newest-first list of (label, pdf url) from the source's page."""
    r = requests.get(source["page"], headers=HEADERS, timeout=30)
    r.raise_for_status()
    found = []
    for href, label in re.findall(r'href="([^"]+\.pdf[^"]*)"[^>]*>(.*?)</a>', r.text, re.I | re.S):
        label = html.unescape(re.sub(r"<[^>]+>", "", label)).strip()
        url = urljoin(source["page"] + "/", html.unescape(href).strip())
        if source["match"].search(label + " " + url) and "minutes" not in (label + url).lower():
            if url not in (u for _, u in found):
                found.append((label, url))
    # Pages list in date order, but not always newest first: sort by any date we can read.
    def when(item):
        d = parse_date(item[0] + " " + item[1])
        return d or 0
    found.sort(key=when, reverse=True)
    return found[: source["keep"]]


def parse_date(s: str) -> int | None:
    s = s.replace("%20", " ").replace("%2C", ",")
    for rx, fmt in [(r"([A-Z][a-z]+ \d{1,2}, \d{4})", "%B %d, %Y"), (r"(\d{1,2}\.\d{1,2}\.\d{4})", "%m.%d.%Y"),
                    (r"(\d{1,2}\.\d{1,2}\.\d{2})\b", "%m.%d.%y")]:
        m = re.search(rx, s)
        if m:
            try:
                return int(datetime.strptime(m.group(1), fmt).timestamp())
            except ValueError:
                pass
    return None


def pdf_text(url: str) -> str:
    r = requests.get(url, headers=HEADERS, timeout=60)
    r.raise_for_status()
    pdf = PdfReader(io.BytesIO(r.content))
    text = "\n".join((p.extract_text() or "") for p in pdf.pages[:25])
    return re.sub(r"[ \t]+", " ", re.sub(r"\n\s*\n+", "\n\n", text)).strip()[:60000]


def to_story(it: dict, source: dict, url: str, published: int) -> dict | None:
    venue = str(it.get("venue") or "").strip()
    if not venue:
        return None
    action = "new" if str(it.get("action", "")).lower().startswith("n") else "transferred"
    kind = str(it.get("kind") or "license").strip().lower()
    area = str(it.get("area") or "").strip()
    address = str(it.get("address") or "").strip()
    where = address if not area or area.lower() in address.lower() else f"{address} ({area})"
    title = f"{venue}: {action} {kind} license, {source['region']}"
    parts = [where, f"Licensee: {it.get('licensee')}" if it.get("licensee") else "",
             str(it.get("license") or ""), f"Hearing {it['hearing']}" if it.get("hearing") else "",
             str(it.get("details") or "")]
    summary = ". ".join(p.strip().rstrip(".") for p in parts if p and p.strip()) + "."
    key = f"{url}#{venue}"
    return {
        "id": story_id(key), "url": url, "title": title[:300], "title_key": title_key(f"{title} {address}"),
        "summary": summary[:600], "source": source["name"], "source_domain": re.sub(r"^https?://(www\.)?", "", source["page"]).split("/")[0],
        "image": None, "tab": "trade", "section": "openings", "reason": "From a liquor license notice.",
        "is_top": 0, "priority": 0, "watch": None, "published_at": min(published, NOW), "fetched_at": NOW,
    }


COLUMNS = ["id", "url", "title", "title_key", "summary", "source", "source_domain", "image", "tab", "section",
           "reason", "is_top", "priority", "watch", "published_at", "fetched_at"]


def main():
    db = None if DRY else D1()
    done = []
    if db:
        rows = db.query("SELECT value FROM settings WHERE key = 'openings_done'")
        done = json.loads(rows[0]["value"]) if rows else []
    report, saved = [], 0
    for source in SOURCES:
        try:
            docs = links(source)
        except Exception as ex:
            report.append(f"{source['name']}: page error {type(ex).__name__}")
            continue
        if not docs:
            report.append(f"{source['name']}: no notices found on the page")
        for label, url in docs:
            if url in done:
                report.append(f"{source['name']}: already read {label[:60]}")
                continue
            try:
                text = pdf_text(url)
                data, used = generate_json(SYSTEM, PROMPT.format(region=source["region"], source=source["name"],
                                                                  label=label, text=text))
            except (AIError, requests.RequestException, Exception) as ex:  # retried next run
                report.append(f"{source['name']}: couldn't read {label[:60]} ({str(ex)[:120]})")
                continue
            published = NOW  # when we found it, so new finds show up as new
            stories = [s for s in (to_story(it, source, url, published) for it in data.get("items") or []
                                   if isinstance(it, dict)) if s]
            report.append(f"{source['name']}: {label[:60]} -> {len(stories)} openings")
            for s in stories:
                report.append(f"  {s['title']} | {s['summary']}")
            if db and stories:
                placeholders = "(" + ",".join("?" * len(COLUMNS)) + ")"
                for i in range(0, len(stories), 100 // len(COLUMNS)):
                    chunk = stories[i:i + 100 // len(COLUMNS)]
                    db.query(f"INSERT OR IGNORE INTO stories ({','.join(COLUMNS)}) VALUES " + ",".join([placeholders] * len(chunk)),
                             [s[c] for s in chunk for c in COLUMNS])
                saved += len(stories)
            done.append(url)
    if db:
        db.query("INSERT INTO settings (key, value) VALUES ('openings_done', ?) "
                 "ON CONFLICT(key) DO UPDATE SET value = excluded.value", [json.dumps(done[-60:])])
    print("\n".join(report))
    print(f"::notice title=New Openings from license notices ({saved} saved)::" +
          "%0A".join(r.replace("%", "%25") for r in report)[:3800])


if __name__ == "__main__":
    main()

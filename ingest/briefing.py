"""Barnaba Daily 6 AM briefing.

Runs from GitHub Actions several times between 4 and 6:30 AM New York time; writes the briefing once a day,
at the first run after 5:00 AM. The AI (see ai.py) writes only from the stories it's given, and every item
links to its source stories. If the AI fails, the briefing falls back to a plain list of top headlines.

  python ingest/briefing.py --should-run   print run=true/false (for the workflow) and exit
  python ingest/briefing.py                write today's briefing if it isn't written yet
  python ingest/briefing.py --force        write it now regardless of the time (replaces today's)
  python ingest/briefing.py --dry-run      build it and print it, save nothing
"""
from __future__ import annotations

import json
import os
import sys
import time
from datetime import datetime
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ai import AIError, generate_json  # noqa: E402
from cloudflare import D1, KV  # noqa: E402
from feeds import DEFAULT_WATCHLISTS  # noqa: E402

NY = ZoneInfo("America/New_York")
NOW = int(time.time())
TODAY = datetime.now(NY)
DATE = TODAY.strftime("%Y-%m-%d")
FORCE, DRY = "--force" in sys.argv, "--dry-run" in sys.argv

# Sections in the same order as the app's tabs: (key, title, how many items, how many stories to give the AI)
SECTIONS = [
    ("sports", "Sports Desk", "4-6", 45),
    ("film", "Film", "2-3", 20),
    ("tech", "Tech", "2-3", 25),
    ("markets", "Markets", "3-5", 30),
    ("trade", "The Trade", "4-6", 45),
    ("world", "Nation & World", "4-5", 30),
]
GUIDE = {
    "sports": "Results from last night first, above all for the Ravens, Orioles and USMNT; then injury news; then any "
              "betting-line news found in the stories.",
    "film": "Notable film news, plus anything new on streaming.",
    "tech": "The biggest tech story, plus AI developments.",
    "markets": "Futures and overnight moves, then news about his holdings (VOO, VXUS, VTI) and the broad market.",
    "trade": "Beer, wine, spirits and RTD industry moves; anything about his watchlist suppliers, brands and "
             "distributors; new non-chain bar and restaurant openings in MD, DC and DE (venue, location and licensee "
             "when the story gives them); notable data or research releases.",
    "world": "The most important US and world news.",
}


def should_run(kv: KV) -> bool:
    if FORCE:
        return True
    if not 5 <= TODAY.hour <= 7:
        print(f"It's {TODAY:%H:%M} in New York; the briefing is written after 5:00 AM.")
        return False
    if kv.get(f"briefing:{DATE}"):
        print(f"Today's briefing ({DATE}) is already written.")
        return False
    return True


def load_stories(db: D1) -> dict[str, list[dict]]:
    rows = db.query(
        "SELECT id, url, title, summary, source, tab, section, watch, priority, is_top, published_at FROM stories "
        "WHERE published_at > ? OR (section = 'research' AND published_at > ?) ORDER BY published_at DESC LIMIT 1500",
        [NOW - 30 * 3600, NOW - 3 * 86400])
    by_tab: dict[str, list[dict]] = {}
    for r in rows:
        by_tab.setdefault(r["tab"], []).append(r)
    picked = {}
    for key, _, _, limit in SECTIONS:
        rows = by_tab.get(key, [])
        # Your teams first, then priority sources and top stories, then newest.
        rows.sort(key=lambda s: (not s["watch"], not s["priority"], not s["is_top"], -s["published_at"]))
        main = [s for s in rows if not s["section"]]
        boxed = [s for s in rows if s["section"]]
        picked[key] = main[: limit - min(len(boxed), limit // 3)] + boxed[: limit // 3]
    return picked


def build_prompt(stories: dict[str, list[dict]], watch: dict) -> tuple[str, str, dict[str, dict]]:
    ids: dict[str, dict] = {}
    blocks = []
    for key, title, _, _ in SECTIONS:
        lines = []
        for s in stories.get(key, []):
            sid = f"s{len(ids) + 1}"
            ids[sid] = s
            when = datetime.fromtimestamp(s["published_at"], NY).strftime("%a %-I:%M %p")
            extra = " [your team]" if s["watch"] else " [priority source]" if s["priority"] else ""
            extra += f" [{s['section']}]" if s["section"] else ""
            summary = f" — {s['summary']}" if s["summary"] else ""
            lines.append(f"{sid} | {s['source']} | {when}{extra} | {s['title']}{summary}")
        blocks.append(f"## {title} (key: {key})\n" + ("\n".join(lines) if lines else "(no stories)"))

    system = (
        "You are the editor of Barnaba Daily, a personal morning newspaper for one reader, Chris. He works in beer and "
        "beverage-alcohol distribution in Maryland. He follows the Baltimore Ravens, Baltimore Orioles and the US men's "
        "national soccer team (USMNT), and holds VOO, VXUS and VTI.\n\n"
        "Strict rules:\n"
        "1. Write ONLY from the stories provided. Never add facts, numbers, names, scores or dates that are not in them.\n"
        "2. Every item cites the ids of the stories it is based on (1 to 3 ids, from the list).\n"
        "3. Each item is one or two short, plain sentences. Neutral tone, no hype, no opinions.\n"
        "4. Don't repeat the same story in two places, except that a Top line story may also appear in its section.\n"
        "5. If a section has nothing worth reporting, return an empty list for it.\n"
        "6. Return JSON only."
    )
    sections_spec = "\n".join(f'- "{k}" ({t}): {n} items. {GUIDE[k]}' for k, t, n, _ in SECTIONS)
    prompt = (
        f"Today is {TODAY:%A, %B %-d, %Y}. Write this morning's briefing.\n\n"
        f"Watchlist suppliers and brands: {', '.join(watch.get('supplier', []))}.\n"
        f"Competing distributors: {', '.join(watch.get('distributor', []))}.\n\n"
        "Return a JSON object shaped exactly like this:\n"
        '{"top": [{"text": "...", "ids": ["s1"]}], "sections": {"sports": [{"text": "...", "ids": ["s3", "s7"]}], '
        '"film": [], "tech": [], "markets": [], "trade": [], "world": []}}\n\n'
        '"top" is the Top line: exactly 3 items, the three most important stories for Chris this morning, one sentence '
        "each.\nSections:\n" + sections_spec + "\n\nStories (id | outlet | published | headline — summary):\n\n"
        + "\n\n".join(blocks)
    )
    return system, prompt, ids


def link(s: dict) -> dict:
    return {"url": s["url"], "source": s["source"], "title": s["title"]}


def clean_items(items, ids: dict[str, dict], limit: int) -> list[dict]:
    out = []
    for it in items if isinstance(items, list) else []:
        if not isinstance(it, dict):
            continue
        text = str(it.get("text") or "").strip()
        refs = [ids[i] for i in (it.get("ids") or []) if isinstance(i, str) and i in ids]
        if text and refs:  # an item with no valid source is dropped: everything must link to a story
            seen, links = set(), []
            for s in refs[:3]:
                if s["url"] not in seen:
                    seen.add(s["url"])
                    links.append(link(s))
            out.append({"text": text[:600], "links": links})
    return out[:limit]


def ai_briefing(stories, watch) -> tuple[dict, str]:
    system, prompt, ids = build_prompt(stories, watch)
    print(f"Asking the AI about {len(ids)} stories ({len(prompt):,} characters).")
    data, used = generate_json(system, prompt)
    top = clean_items(data.get("top"), ids, 3)
    secs = data.get("sections") or {}
    sections = []
    for key, title, n, _ in SECTIONS:
        sections.append({"key": key, "title": title,
                         "items": clean_items(secs.get(key), ids, int(n.split("-")[-1]))})
    filled = sum(1 for s in sections if s["items"])
    if len(top) < 2 or filled < 3:
        raise AIError(f"answer too thin (top line: {len(top)}, sections with items: {filled})")
    return {"top": top, "sections": sections}, used


def fallback_briefing(stories) -> dict:
    """Plain top headlines, used when the AI isn't available."""
    sections = []
    for key, title, n, _ in SECTIONS:
        rows = [s for s in stories.get(key, []) if not s["section"]][: int(n.split("-")[-1])]
        sections.append({"key": key, "title": title, "items": [{"text": s["title"], "links": [link(s)]} for s in rows]})
    top = []
    for key in ("sports", "world", "trade", "markets"):
        rows = [s for s in stories.get(key, []) if not s["section"]]
        if rows and len(top) < 3:
            top.append({"text": rows[0]["title"], "links": [link(rows[0])]})
    return {"top": top, "sections": sections}


ESPN_GAME = {"nfl": "https://www.espn.com/nfl/game/_/gameId/{}", "mlb": "https://www.espn.com/mlb/game/_/gameId/{}",
             "soccer": "https://www.espn.com/soccer/match/_/gameId/{}"}


def fmt_spread(g: dict, v) -> str:
    if v is None:
        return "no line"
    if v == 0:
        return "pick'em"
    return f"{g['home']['short']} {v:+g}" if v < 0 else f"{g['away']['short']} -{v:g}"


def line_items(kv: KV | None) -> list[dict]:
    """Today's games with a notable line move (from the Worker's live data), for the Sports Desk section."""
    if kv is None:
        return []
    games = []
    for part in ("nfl", "other"):
        try:
            data = kv.get(f"live:{part}") or {}
        except Exception as ex:  # live data is a bonus; never block the briefing
            print(f"Live data unavailable: {ex}")
            data = {}
        games += data.get("games") or []
    out = []
    for g in games:
        start = datetime.fromtimestamp(g.get("start") or 0, NY)
        if start.date() != TODAY.date() or g.get("state") != "pre":
            continue
        sp, osp, tot, otot = g.get("spread"), g.get("openSpread"), g.get("total"), g.get("openTotal")
        moved_sp = sp is not None and osp is not None and abs(sp - osp) >= 1
        moved_tot = tot is not None and otot is not None and abs(tot - otot) >= 1.5
        if not (moved_sp or moved_tot or g.get("team")):
            continue
        bits = []
        if sp is not None:
            bits.append(fmt_spread(g, sp) + (f", opened {fmt_spread(g, osp)}" if moved_sp else ""))
        if tot is not None:
            bits.append(f"total {tot:g}" + (f", opened {otot:g}" if moved_tot else ""))
        if not bits:
            continue
        text = f"{g['away']['short']} at {g['home']['short']} ({start.strftime('%-I:%M %p')}): " + "; ".join(bits) + "."
        url = ESPN_GAME.get(g.get("league"), ESPN_GAME["nfl"]).format(g.get("espn"))
        out.append({"text": text, "links": [{"url": url, "source": "ESPN", "title": g.get("name", "")}],
                    "_rank": (not g.get("team"), -(abs((sp or 0) - (osp or sp or 0))))})
    out.sort(key=lambda x: x["_rank"])
    for x in out:
        x.pop("_rank")
    return out[:4]


def weather_line(kv: KV | None) -> str | None:
    """One sentence of weather for the top of the briefing (from the Worker's live data)."""
    if kv is None:
        return None
    try:
        w = kv.get("live:weather") or {}
    except Exception as ex:
        print(f"Weather unavailable: {ex}")
        return None
    c, days = w.get("current") or {}, w.get("days") or []
    if c.get("temp") is None or not days:
        return None
    d = days[0]
    text = (f"{w.get('place')}: {c['temp']}° and {(c.get('text') or '').lower()} now; "
            f"high {d.get('hi')}°, low {d.get('lo')}°")
    if d.get("pop"):
        text += f", {d['pop']}% chance of rain or snow"
    text += "."
    for a in (w.get("alerts") or [])[:2]:
        text += f" {a.get('event')} in effect."
    return text


def main():
    kv = None if DRY else KV()
    if "--should-run" in sys.argv:
        ok = should_run(kv)
        out = os.environ.get("GITHUB_OUTPUT")
        if out:
            with open(out, "a") as f:
                f.write(f"run={'true' if ok else 'false'}\n")
        print(f"run={'true' if ok else 'false'}")
        return
    if not DRY and not should_run(kv):
        return

    db = D1()
    rows = db.query("SELECT kind, value FROM watchlists")
    watch: dict[str, list[str]] = {}
    for r in rows:
        watch.setdefault(r["kind"], []).append(r["value"])
    watch = watch or DEFAULT_WATCHLISTS
    stories = load_stories(db)

    try:
        body, used = ai_briefing(stories, watch)
        fallback, note = False, f"Written by {used}"
    except AIError as ex:
        print(f"::warning title=AI briefing failed; using top headlines::{str(ex)[:900].replace(chr(10), ' ')}")
        body, used, fallback, note = fallback_briefing(stories), "none", True, f"AI unavailable: {str(ex)[:200]}"

    line_moves = line_items(kv)
    if line_moves:
        for sec in body["sections"]:
            if sec["key"] == "sports":
                sec["items"] += line_moves

    briefing = {
        "weather": weather_line(kv),
        "date": DATE,
        "dateline": TODAY.strftime("%A, %B %-d, %Y"),
        "edition": "6:00 AM Edition",
        "generated_at": int(time.time()),
        "engine": used,
        "fallback": fallback,
        **body,
    }
    items = len(briefing["top"]) + sum(len(s["items"]) for s in briefing["sections"])
    if DRY:
        print(json.dumps(briefing, indent=2, ensure_ascii=False))
        lines = [f"engine: {used}, fallback: {fallback}, items: {items}", "TOP LINE:"] + [f"- {t['text']}" for t in briefing["top"]]
        for sec in briefing["sections"]:
            lines += [f"{sec['title'].upper()}:"] + [f"- {t['text']} ({', '.join(l['source'] for l in t['links'])})" for t in sec["items"]]
        print("::notice title=Briefing preview::" + "%0A".join(x.replace("%", "%25") for x in lines))
        return
    kv.put(f"briefing:{DATE}", briefing, ttl=45 * 86400)
    kv.put("briefing:latest", briefing)
    print(f"::notice title=Briefing {DATE}::{note}; {items} items; fallback={fallback}")


if __name__ == "__main__":
    main()

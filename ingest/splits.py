"""Sports Desk → Betting: betting splits, the share of bets and the share of money on each side of each game.

When a side has a much bigger share of the money than of the bets, fewer but larger bets are on it, which is the
usual sign of sharp (professional) money. When a side has most of the bets, it's the public side.

Source: ScoresAndOdds' free public consensus pages (one per league, no key, no sign-in). They show the share of bets
and money for the spread, the total and the moneyline. The page has no JSON feed, so this job reads the bar widths
from its HTML; if the layout changes, it finds no games and leaves the last good copy in place.

One KV write per run (key splits), and only when the numbers changed. The Worker starts this job every hour from
9 AM to midnight in New York (src/live.js), so it stays far under the free plan's 1,000 writes a day.

Usage: python ingest/splits.py [--dry-run] [--league nfl]
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sys
import time
from datetime import datetime, timedelta, timezone

import requests

BASE = "https://www.scoresandodds.com"
LEAGUES = ["nfl", "ncaaf", "nba", "ncaab", "nhl", "mlb"]
UA = {"User-Agent": "Mozilla/5.0 (compatible; BarnabaDaily/1.0; personal news app)"}

CARD = re.compile(r'<div class="trend-card consensus consensus-table-(spread|total|moneyline)--\d+')
NAME = re.compile(r'<span class="team-name">\s*<span>([^<]*)</span>')
TIME = re.compile(r'data-role="localtime" data-value="([^"]+)"')
EVENT = re.compile(r'data-event="([a-z]+/\d+)"')
LINK = re.compile(r'<div class="event-info">\s*<a href="([^"]+)"')
SIDE = re.compile(r'<strong>(.*?)</strong>', re.S)
TAG = re.compile(r'<[^>]+>')
WIDTH = re.compile(r'class="percentage-([ab])" style="width:\s*(\d+(?:\.\d+)?)%')


def get(url: str, tries: int = 3) -> str | None:
    for i in range(tries):
        try:
            r = requests.get(url, headers=UA, timeout=30)
            if r.status_code == 404:
                return None
            if r.ok:
                return r.text
        except requests.RequestException:
            pass
        time.sleep(2 * (i + 1))
    return None


def side_line(label: str) -> float | None:
    """The number in a side label such as 'NE (+10.5)' or 'o47.5'."""
    m = re.search(r"[(ou]*([+-]?\d+(?:\.\d+)?)\)?\s*$", label)
    return float(m.group(1)) if m else None


def parse(page: str, league: str) -> list[dict]:
    """Every game on one league's consensus page, with bets and money shares for each market.

    Shares are for the away side (spread, moneyline) or the over (total); the other side is 100 minus that.
    """
    games: dict[str, dict] = {}
    starts = [m.start() for m in CARD.finditer(page)] + [len(page)]
    for i, m in enumerate(CARD.finditer(page)):
        chunk = page[m.start():starts[i + 1]]
        market = m.group(1)
        ev = EVENT.search(chunk)
        names = NAME.findall(chunk)
        widths = WIDTH.findall(chunk)
        a = [float(w) for k, w in widths if k == "a"]
        if not ev or len(names) < 2 or len(a) < 2:
            continue
        gid = ev.group(1).split("/")[1]
        t = TIME.search(chunk)
        link = LINK.search(chunk)
        g = games.setdefault(gid, {
            "id": gid,
            "a": html.unescape(names[0]).strip(), "h": html.unescape(names[1]).strip(),
            "t": t.group(1) if t else None,
            "url": BASE + link.group(1) if link else f"{BASE}/{league}/consensus-picks",
        })
        sides = [re.sub(r"\s+", " ", html.unescape(TAG.sub(" ", x))).replace("( ", "(").replace(" )", ")").strip()
                 for x in SIDE.findall(chunk)[:2]]
        row = {"bets": round(a[0]), "money": round(a[1])}
        if len(sides) == 2:
            row["sides"] = sides
            if market != "total":
                g.setdefault("aa", sides[0].split(" (")[0])
                g.setdefault("ha", sides[1].split(" (")[0])
            if market == "spread":
                row["line"] = side_line(sides[0])  # away side's spread
            elif market == "total":
                row["line"] = side_line(sides[0]) or side_line(sides[1])
        g[{"spread": "sp", "total": "tot", "moneyline": "ml"}[market]] = row
    return sorted(games.values(), key=lambda g: g["t"] or "")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--league", choices=LEAGUES)
    args = ap.parse_args()

    old, kv = {}, None
    if not args.dry_run:
        from cloudflare import KV
        kv = KV()
        try:
            old = kv.get("splits") or {}
        except Exception as e:  # noqa: BLE001
            print("could not read the last copy:", e)

    cutoff = (datetime.now(timezone.utc) - timedelta(hours=4)).strftime("%Y-%m-%dT%H:%M")
    leagues = {}
    for lg in [args.league] if args.league else LEAGUES:
        page = get(f"{BASE}/{lg}/consensus-picks")
        if page is None:
            print(f"{lg}: page not reached, keeping the last copy")
            if lg in (old.get("leagues") or {}):
                leagues[lg] = old["leagues"][lg]
            continue
        games = [g for g in parse(page, lg) if (g["t"] or "9") >= cutoff]
        print(f"{lg}: {len(games)} games")
        for g in games[:3]:
            print("  ", json.dumps(g))
        if not games and "trend-card" in page and lg in (old.get("leagues") or {}):
            print(f"{lg}: page layout may have changed, keeping the last copy")
            leagues[lg] = old["leagues"][lg]
            continue
        leagues[lg] = games

    out = {"leagues": leagues, "source": "ScoresAndOdds consensus"}
    if args.dry_run:
        print(json.dumps(out)[:2000])
        return 0
    if old.get("leagues") == leagues:
        print("no change, nothing written")
        return 0
    out["updated"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    kv.put("splits", out, ttl=3 * 86400)
    print("saved", sum(len(v) for v in leagues.values()), "games")
    return 0


if __name__ == "__main__":
    sys.exit(main())

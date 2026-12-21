"""Sports Desk → Betting: records against the spread and over/under for every team, and league-wide trends.

ESPN's past scoreboards give final scores but no betting lines, so for each finished game this job asks ESPN's
public odds service for the game's closing line (DraftKings), then works out who covered and whether the game went
over. Results are kept in a small cache between runs (GitHub's actions/cache), so after the first run each day only
needs the newest games. One compact summary per league goes to KV (key trends:<league>), one write per league a run.

Free: ESPN's public JSON needs no key. Usage: python ingest/trends.py [--dry-run] [--league nfl]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import requests

SITE = "https://site.api.espn.com/apis/site/v2/sports"
CORE = "https://sports.core.api.espn.com/v2/sports"
UA = {"User-Agent": "BarnabaDaily/1.0 (personal news app)"}
CACHE_FILE = os.path.join(os.path.dirname(__file__), "..", ".cache", "trends-cache.json")

# days: how far back to look for basketball, hockey and baseball (football always takes the whole season, week by week).
# hfa: home edge in points added to the power index gap (the indexes are for a neutral field).
# min: the fewest games a team needs before it shows up in the best/worst lists.
LEAGUES = {
    "nfl": dict(site="football/nfl", core="football/leagues/nfl", sport="football", pi="fpi", hfa=1.5, min=5, extra=""),
    "ncaaf": dict(site="football/college-football", core="football/leagues/college-football", sport="football", pi="fpi",
                  hfa=2.5, min=5, extra="&groups=80&limit=300"),
    "nba": dict(site="basketball/nba", core="basketball/leagues/nba", sport="basketball", pi="bpi", hfa=2.0, min=8,
                extra="&limit=300", days=80),
    "ncaab": dict(site="basketball/mens-college-basketball", core="basketball/leagues/mens-college-basketball",
                  sport="basketball", pi="bpi", hfa=3.0, min=6, extra="&groups=50&limit=300", days=35),
    # Hockey, like baseball, is bet on the moneyline; the puck line is always 1.5 goals.
    "nhl": dict(site="hockey/nhl", core="hockey/leagues/nhl", sport="hockey", pi=None, hfa=0, min=10,
                extra="&limit=300", days=60),
    "mlb": dict(site="baseball/mlb", core="baseball/leagues/mlb", sport="baseball", pi=None, hfa=0, min=15,
                extra="&limit=300", days=60),
}
# Favorite size buckets, in points (baseball and hockey use the moneyline instead, so no buckets).
MONEYLINE_SPORTS = ("baseball", "hockey")
BUCKETS = {"football": [(0, 3), (3.5, 7), (7.5, 13.5), (14, 99)], "basketball": [(0, 4.5), (5, 9.5), (10, 99)]}

session = requests.Session()
session.headers.update(UA)


def get(url: str, tries: int = 3):
    for i in range(tries):
        try:
            r = session.get(url, timeout=30)
            if r.status_code == 404:
                return None
            if r.ok:
                return r.json()
        except (requests.RequestException, ValueError):
            pass
        time.sleep(2 * (i + 1))
    return None


def load_cache() -> dict:
    try:
        with open(CACHE_FILE) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save_cache(c: dict) -> None:
    os.makedirs(os.path.dirname(CACHE_FILE), exist_ok=True)
    with open(CACHE_FILE, "w") as f:
        json.dump(c, f, separators=(",", ":"))


# ------------------------------------------------------------------ finished games
def game_rows(sb: dict, teams: dict) -> list[dict]:
    """Finished regular-season and postseason games from one scoreboard, and the team names seen."""
    out = []
    for e in (sb or {}).get("events", []):
        if (e.get("season") or {}).get("type") not in (2, 3):
            continue
        c = (e.get("competitions") or [{}])[0]
        if not ((c.get("status") or {}).get("type") or {}).get("completed"):
            continue
        sides = {x.get("homeAway"): x for x in c.get("competitors", [])}
        if "home" not in sides or "away" not in sides:
            continue
        row = {"id": e["id"], "d": e.get("date", "")[:10], "n": bool(c.get("neutralSite"))}
        for k in ("home", "away"):
            t = sides[k].get("team") or {}
            teams[t.get("id")] = {"a": t.get("abbreviation", ""), "n": t.get("displayName", ""),
                                  "s": t.get("shortDisplayName") or t.get("name") or t.get("displayName", "")}
            try:
                row[k[0] + "s"] = int(float(sides[k].get("score") or 0))
            except ValueError:
                row[k[0] + "s"] = 0
            row[k[0]] = t.get("id")
        out.append(row)
    return out


def closing_line(lg: dict, event_id: str) -> dict | None:
    """The closing spread (home side), total and moneylines for one game, from ESPN's odds service."""
    d = get(f"{CORE}/{lg['core']}/events/{event_id}/competitions/{event_id}/odds")
    if d is None:
        return None
    items = sorted(d.get("items") or [], key=lambda x: (x.get("provider") or {}).get("priority", 99))
    for it in items:
        sp, tot = it.get("spread"), it.get("overUnder")
        h, a = it.get("homeTeamOdds") or {}, it.get("awayTeamOdds") or {}
        if sp is None and tot is None and h.get("moneyLine") is None:
            continue
        line = {"sp": sp, "t": tot, "hm": h.get("moneyLine"), "am": a.get("moneyLine")}
        op = ((h.get("open") or {}).get("pointSpread") or {}).get("american")
        try:
            line["osp"] = float(op) if op not in (None, "", "EVEN", "PK") else (0.0 if op in ("EVEN", "PK") else None)
        except ValueError:
            pass
        return line
    return {}


def finished_games(key: str, lg: dict, cache: dict, sb_now: dict, teams: dict) -> tuple[list[dict], str]:
    """Every finished game in the window, each with its closing line."""
    store = cache.setdefault(key, {"days": {}, "lines": {}})
    now = datetime.now(timezone.utc)
    pages = []  # (cache key or None, url)
    if lg["sport"] == "football":
        cal = ((sb_now.get("leagues") or [{}])[0].get("calendar")) or []
        for part in cal:
            st = str(part.get("value"))
            if st not in ("2", "3"):
                continue
            for w in part.get("entries") or []:
                start = w.get("startDate", "")
                if not start or start > now.strftime("%Y-%m-%dT%H:%MZ"):
                    continue
                done = (w.get("endDate") or "") < (now - timedelta(days=2)).strftime("%Y-%m-%dT%H:%MZ")
                pages.append((f"{st}-{w.get('value')}" if done else None,
                              f"{SITE}/{lg['site']}/scoreboard?seasontype={st}&week={w.get('value')}{lg['extra'] or '&limit=300'}"))
        label = f"{(sb_now.get('season') or {}).get('year', '')} season to date"
    else:
        season = (sb_now.get("leagues") or [{}])[0].get("season") or {}
        start = datetime.now(timezone.utc) - timedelta(days=lg["days"])
        try:
            s0 = datetime.fromisoformat(season.get("startDate", "").replace("Z", "+00:00"))
            start = max(start, s0)
        except ValueError:
            pass
        day = start
        while day.date() < now.date():
            ds = day.strftime("%Y%m%d")
            done = day.date() < (now - timedelta(days=2)).date()
            pages.append((ds if done else None, f"{SITE}/{lg['site']}/scoreboard?dates={ds}{lg['extra']}"))
            day += timedelta(days=1)
        # The window starts at the season's start when that's later than the usual look-back, so it's the whole season.
        label = "season to date" if start > datetime.now(timezone.utc) - timedelta(days=lg["days"] - 1) else f"last {lg['days']} days"
        if start.date() >= now.date():
            label = "season not started"

    def page(p):
        ck, url = p
        if ck and ck in store["days"]:
            return store["days"][ck]
        rows = game_rows(get(url), teams)
        if ck:
            store["days"][ck] = rows
        return rows

    with ThreadPoolExecutor(8) as ex:
        games = [g for rows in ex.map(page, pages) for g in rows]
    # Team names for games read from the cache.
    games = list({g["id"]: g for g in games}.values())
    need = [g["id"] for g in games if g["id"] not in store["lines"]]
    with ThreadPoolExecutor(8) as ex:
        for gid, line in zip(need, ex.map(lambda i: closing_line(lg, i), need)):
            if line is not None:
                store["lines"][gid] = line
    for g in games:
        g.update(store["lines"].get(g["id"]) or {})
    keep = {g["id"] for g in games}
    store["lines"] = {k: v for k, v in store["lines"].items() if k in keep}
    return games, label


# ------------------------------------------------------------------ records
def rec():
    return [0, 0, 0]


def pct(r):
    n = r[0] + r[1]
    return round(100 * r[0] / n) if n else None


def team_names(lg: dict, teams: dict) -> None:
    d = get(f"{SITE}/{lg['site']}/teams?limit=1000") or {}
    for sp in d.get("sports", []):
        for l in sp.get("leagues", []):
            for t in l.get("teams", []):
                t = t.get("team") or {}
                if t.get("id") and t["id"] not in teams:
                    teams[t["id"]] = {"a": t.get("abbreviation", ""), "n": t.get("displayName", ""),
                                      "s": t.get("shortDisplayName") or t.get("displayName", "")}


def power_index(lg: dict, year) -> dict:
    if not lg["pi"] or not year:
        return {}
    out, page = {}, 1
    while page <= 10:
        d = get(f"{CORE}/{lg['core']}/seasons/{year}/powerindex?limit=500&page={page}")
        if not d:
            break
        for it in d.get("items") or []:
            m = re.search(r"/teams/(\d+)", ((it.get("team") or {}).get("$ref")) or "")
            if not m:
                continue
            stats = {s.get("name"): s.get("value") for s in (it.get("predictives") or []) + (it.get("stats") or [])}
            if stats.get(lg["pi"]) is not None:
                out[m.group(1)] = [round(float(stats[lg["pi"]]), 1), int(stats.get(lg["pi"] + "rank") or 0) or None]
        if page >= (d.get("pageCount") or 1):
            break
        page += 1
    return out


def summarize(key: str, lg: dict, games: list[dict], teams: dict, pi: dict, label: str) -> dict:
    baseball = lg["sport"] in MONEYLINE_SPORTS  # favorite by the moneyline; run line or puck line of 1.5
    T = {}

    def team(tid):
        return T.setdefault(tid, {"su": rec(), "ats": rec(), "ou": rec(), "hats": rec(), "aats": rec(), "fats": rec(),
                                  "dats": rec(), "fsu": rec(), "dsu": rec(), "hsu": rec(), "asu": rec(),
                                  "pf": 0, "pa": 0, "g": 0, "cov": [], "log": []})

    L = {"hsu": rec(), "hats": rec(), "fsu": rec(), "fats": rec(), "ou": rec(), "pts": [], "line": [], "n": 0, "lined": 0,
         "bk": [rec() for _ in BUCKETS.get(lg["sport"], [])], "big_dog": rec(), "rl": rec()}
    games.sort(key=lambda g: g["d"])
    for g in games:
        hs, as_ = g["hs"], g["as"]
        L["n"] += 1
        sp, tot = g.get("sp"), g.get("t")
        hm, am = g.get("hm"), g.get("am")
        if not g["n"]:
            L["hsu"][0 if hs > as_ else 1 if hs < as_ else 2] += 1
        # Who was favored: the spread (football, basketball) or the moneyline (baseball, hockey).
        fav = None
        if baseball and hm is not None and am is not None and hm != am:
            fav = "h" if hm < am else "a"
        elif sp is not None and sp != 0:
            fav = "h" if sp < 0 else "a"
        if fav:
            L["fsu"][0 if (hs > as_) == (fav == "h") and hs != as_ else 1 if hs != as_ else 2] += 1
        cover = None  # home margin against the spread
        if sp is not None:
            L["lined"] += 1
            cover = hs - as_ + sp
            if not g["n"]:
                L["hats"][0 if cover > 0 else 1 if cover < 0 else 2] += 1
            if fav:
                fc = cover if fav == "h" else -cover
                L["fats"][0 if fc > 0 else 1 if fc < 0 else 2] += 1
                size = abs(sp)
                for i, (lo, hi) in enumerate(BUCKETS.get(lg["sport"], [])):
                    if lo <= size <= hi:
                        L["bk"][i][0 if fc > 0 else 1 if fc < 0 else 2] += 1
            if baseball and fav:  # run line or puck line: did the favorite win by 2 or more?
                fm = (hs - as_) if fav == "h" else (as_ - hs)
                L["rl"][0 if fm >= 2 else 1] += 1
        ou = None
        if tot:
            L["line"].append(tot)
            ou = (hs + as_) - tot
            L["ou"][0 if ou > 0 else 1 if ou < 0 else 2] += 1
        L["pts"].append(hs + as_)
        for side, me, them in (("h", hs, as_), ("a", as_, hs)):
            t = team(g[side])
            t["g"] += 1
            t["pf"] += me
            t["pa"] += them
            r = 0 if me > them else 1 if me < them else 2
            t["su"][r] += 1
            t["hsu" if side == "h" else "asu"][r] += 1
            if fav:
                t["fsu" if fav == side else "dsu"][r] += 1
            mine_cov = None
            if cover is not None:
                mine_cov = cover if side == "h" else -cover
                a = 0 if mine_cov > 0 else 1 if mine_cov < 0 else 2
                t["ats"][a] += 1
                t["hats" if side == "h" else "aats"][a] += 1
                if fav:
                    t["fats" if fav == side else "dats"][a] += 1
                t["cov"].append(mine_cov)
            if ou is not None:
                t["ou"][0 if ou > 0 else 1 if ou < 0 else 2] += 1
            opp = teams.get(g["a" if side == "h" else "h"], {}).get("a", "")
            line_me = None if sp is None else (sp if side == "h" else -sp)
            t["log"].append([g["d"], ("" if side == "h" else "@") + opp, me, them, line_me, tot,
                             "WLP"[0 if (mine_cov or 0) > 0 else 1 if (mine_cov or 0) < 0 else 2] if mine_cov is not None else "",
                             "OUP"[0 if ou > 0 else 1 if ou < 0 else 2] if ou is not None else ""])

    out_teams = {}
    college = key.startswith("ncaa")
    for tid, t in T.items():
        if college and len(t["cov"]) < 3:  # small schools that played a top team once or twice
            continue
        nm = teams.get(tid, {})
        o = {k: t[k] for k in ("su", "ats", "ou", "hats", "aats", "fats", "dats", "fsu", "dsu", "hsu", "asu")}
        o.update({"a": nm.get("a", ""), "n": nm.get("n", ""), "s": nm.get("s", ""), "g": t["g"],
                  "ppg": round(t["pf"] / t["g"], 1) if t["g"] else None, "opp": round(t["pa"] / t["g"], 1) if t["g"] else None,
                  "cov": round(sum(t["cov"]) / len(t["cov"]), 1) if t["cov"] else None,
                  "last": t["log"][-(6 if college else 10):]})
        # Streaks: covers (or non-covers) in a row, and overs/unders in a row.
        for key2, idx, words in (("ats_streak", 6, "WL"), ("ou_streak", 7, "OU")):
            seq = [x[idx] for x in t["log"] if x[idx] in words]
            n = 0
            while n < len(seq) and seq[-1 - n] == (seq[-1] if seq else ""):
                n += 1
            o[key2] = f"{seq[-1]}{n}" if seq else ""
        if tid in pi:
            o["pi"], o["pir"] = pi[tid]
        out_teams[tid] = o

    def leaders(field, best=True, key2=None):
        rows = [(tid, t) for tid, t in out_teams.items() if t[field][0] + t[field][1] >= lg["min"]]
        rows.sort(key=lambda x: ((x[1][field][0] / (x[1][field][0] + x[1][field][1])), x[1][field][0] + x[1][field][1]), reverse=best)
        return [tid for tid, _ in rows[:6]]

    league = {
        "games": L["n"], "lined": L["lined"], "hsu": L["hsu"], "hats": L["hats"], "fsu": L["fsu"], "fats": L["fats"],
        "ou": L["ou"], "avg_pts": round(sum(L["pts"]) / len(L["pts"]), 1) if L["pts"] else None,
        "avg_line": round(sum(L["line"]) / len(L["line"]), 1) if L["line"] else None,
        "buckets": [{"lo": lo, "hi": hi, "rec": L["bk"][i]} for i, (lo, hi) in enumerate(BUCKETS.get(lg["sport"], []))],
    }
    if baseball:
        league["rl"] = L["rl"]
    return {
        "league": key, "updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"), "window": label,
        "pi": lg["pi"], "hfa": lg["hfa"], "min": lg["min"], "trends": league, "teams": out_teams,
        "top": {"ats": leaders("ats"), "ats_worst": leaders("ats", False), "over": leaders("ou"), "under": leaders("ou", False)},
    }


def run(key: str, cache: dict) -> dict:
    lg = LEAGUES[key]
    sb_now = get(f"{SITE}/{lg['site']}/scoreboard?limit=1") or {}
    teams = {}
    games, label = finished_games(key, lg, cache, sb_now, teams)
    team_names(lg, teams)
    year = ((sb_now.get("season") or {}).get("year")) or ((sb_now.get("leagues") or [{}])[0].get("season") or {}).get("year")
    pi = power_index(lg, year)
    out = summarize(key, lg, games, teams, pi, label)
    lined = out["trends"]["lined"]
    print(f"{key}: {len(games)} finished games ({label}), {lined} with a closing line, {len(out['teams'])} teams, "
          f"{len(pi)} power ratings, {len(json.dumps(out)) // 1024} KB")
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--league", choices=list(LEAGUES))
    ap.add_argument("--out", help="with --dry-run, also write each league's summary to this folder")
    args = ap.parse_args()
    cache = load_cache()
    kv = None
    if not args.dry_run:
        sys.path.insert(0, os.path.dirname(__file__))
        from cloudflare import KV
        kv = KV()
    failed = []
    for key in [args.league] if args.league else LEAGUES:
        try:
            out = run(key, cache)
        except Exception as ex:  # one league failing shouldn't stop the rest
            print(f"{key}: failed ({type(ex).__name__}: {ex})")
            failed.append(key)
            continue
        save_cache(cache)
        if args.dry_run:
            if args.out:
                os.makedirs(args.out, exist_ok=True)
                with open(os.path.join(args.out, f"trends-{key}.json"), "w") as f:
                    json.dump(out, f)
            t = out["trends"]
            print(f"  home ATS {t['hats']}, favorites ATS {t['fats']}, over/under {t['ou']}, avg total {t['avg_pts']} vs line {t['avg_line']}")
            for tid in out["top"]["ats"][:3]:
                tm = out["teams"][tid]
                print(f"  best ATS: {tm['n']} {tm['ats']} cover {tm['cov']} pi {tm.get('pi')}")
            bal = next((t for t in out["teams"].values() if t["a"] in ("BAL",)), None)
            if bal:
                print(f"  BAL: SU {bal['su']} ATS {bal['ats']} home {bal['hats']} away {bal['aats']} fav {bal['fats']} dog {bal['dats']} O/U {bal['ou']} last {bal['last'][-3:]}")
        else:
            kv.put(f"trends:{key}", out, ttl=14 * 86400)
    if failed and len(failed) == len(LEAGUES):
        sys.exit("Every league failed.")


if __name__ == "__main__":
    main()

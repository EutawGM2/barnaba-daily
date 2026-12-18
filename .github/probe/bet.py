import json, urllib.request
UA = {"User-Agent": "BarnabaDaily/1.0 (personal news app)"}
def get(u):
    try: return json.loads(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60).read())
    except Exception as ex: print("ERR", u[:120], ex); return {}
S = "https://site.api.espn.com/apis/site/v2/sports"
def odds_of(c):
    o = (c.get("odds") or [None])[0]
    if not o: return None
    keep = {k: o.get(k) for k in ("details", "overUnder", "spread", "provider")}
    keep["provider"] = (o.get("provider") or {}).get("name")
    for k in ("pointSpread", "total", "moneyline", "open", "current", "homeTeamOdds", "awayTeamOdds"):
        if k in o: keep[k] = o[k]
    return keep
for name, u in [("nfl past wk10", f"{S}/football/nfl/scoreboard?week=10&seasontype=2&dates=2026"), ("nfl past wk10 nodates", f"{S}/football/nfl/scoreboard?week=10&seasontype=2"),
                ("nfl now", f"{S}/football/nfl/scoreboard"), ("ncaaf past", f"{S}/football/college-football/scoreboard?week=10&seasontype=2&groups=80&limit=300"),
                ("nba past", f"{S}/basketball/nba/scoreboard?dates=20261210"), ("ncaab past", f"{S}/basketball/mens-college-basketball/scoreboard?dates=20261210&groups=50&limit=300"),
                ("mlb past", f"{S}/baseball/mlb/scoreboard?dates=20260815")]:
    d = get(u); ev = d.get("events", [])
    withodds = [e for e in ev if odds_of(e["competitions"][0])]
    print("SB", name, "events", len(ev), "with odds", len(withodds), "season", (d.get("season") or {}).get("year"), "week", (d.get("week") or {}).get("number"))
    if withodds:
        e = withodds[0]; c = e["competitions"][0]
        print("   ", e["shortName"], e["status"]["type"]["state"], [(t["homeAway"], t["team"]["abbreviation"], t.get("score")) for t in c["competitors"]])
        print("   ODDS", json.dumps(odds_of(c))[:1500])
# Ravens schedule + summary for next game
sch = get(f"{S}/football/nfl/teams/33/schedule")
evs = sch.get("events", [])
nxt = next((e for e in evs if e["competitions"][0]["status"]["type"]["state"] != "post"), evs[-1] if evs else None)
print("RAVENS", (sch.get("team") or {}).get("displayName"), "events", len(evs), "next", nxt and nxt["shortName"], nxt and nxt["date"], nxt and nxt["id"])
if nxt:
    sm = get(f"{S}/football/nfl/summary?event={nxt['id']}")
    print("SUMMARY keys", list(sm.keys()))
    for k in ("pickcenter", "againstTheSpread", "predictor", "injuries", "lastFiveGames", "leaders", "standings", "odds", "gameInfo", "news", "broadcasts", "seasonseries"):
        v = sm.get(k); print("  ", k, (json.dumps(v)[:900] if v else v))
    comp = nxt["competitions"][0]
    mv = get(f"https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/{nxt['id']}/competitions/{comp['id']}/odds")
    print("CORE ODDS", json.dumps(mv)[:1500])
    items = mv.get("items") or []
    if items:
        ref = items[0].get("$ref", "")
        it = get(ref) if ref else items[0]
        print("CORE ODDS ITEM", json.dumps(it)[:2500])
        prov = (it.get("provider") or {}).get("id")
        hm = get(f"https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/{nxt['id']}/competitions/{comp['id']}/odds/{prov}/history/0/movement?limit=100")
        print("MOVEMENT", json.dumps(hm)[:1500])
fpi = get("https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons/2026/powerindex?limit=40")
print("FPI", json.dumps(fpi)[:800])
o = get(f"{S}/baseball/mlb/teams/1/schedule?season=2026")
print("ORIOLES", (o.get("team") or {}).get("displayName"), len(o.get("events", [])))

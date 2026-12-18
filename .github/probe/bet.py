import json, urllib.request
UA = {"User-Agent": "BarnabaDaily/1.0 (personal news app)"}
def get(u):
    try: return json.loads(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60).read())
    except Exception as ex: print("ERR", u[:140], ex); return {}
C = "https://sports.core.api.espn.com/v2/sports"
S = "https://site.api.espn.com/apis/site/v2/sports"
def strip(o):
    if isinstance(o, dict): return {k: strip(v) for k, v in o.items() if k not in ("links", "logos", "logo", "uid", "$ref") }
    if isinstance(o, list): return [strip(x) for x in o]
    return o
for lg, path, team, typ in [("nfl", "football/leagues/nfl", 33, 2), ("mlb", "baseball/leagues/mlb", 1, 2), ("nba", "basketball/leagues/nba", 13, 2), ("ncaaf", "football/leagues/college-football", 2426, 2), ("ncaab", "basketball/leagues/mens-college-basketball", 120, 2)]:
    season = 2027 if lg in ("nba", "ncaab") else 2026
    r = get(f"{C}/{path}/seasons/{season}/types/{typ}/teams/{team}/odds-records")
    print("OR", lg, json.dumps(strip(r))[:1800])
    if not r:
        r = get(f"{C}/{path}/seasons/{season}/types/{typ}/teams/{team}/ats")
        print("ATS", lg, json.dumps(strip(r))[:1500])
# summary againstTheSpread structure
sm = get(f"{S}/football/nfl/summary?event=401873128")
print("NFL ATS", json.dumps(strip(sm.get("againstTheSpread")))[:1500])
print("NFL LAST5", json.dumps(strip(sm.get("lastFiveGames")))[:1500])
print("NFL INJ", json.dumps(strip(sm.get("injuries")))[:1200])
# a past NFL game: core odds still there?
sb = get(f"{S}/football/nfl/scoreboard?week=10&seasontype=2")
e = sb["events"][0]
po = get(f"{C}/football/leagues/nfl/events/{e['id']}/competitions/{e['id']}/odds")
print("PAST CORE ODDS", e["shortName"], json.dumps(strip(po))[:900])
ps = get(f"{S}/football/nfl/summary?event={e['id']}")
print("PAST PICKCENTER", json.dumps(strip(ps.get("pickcenter")))[:700])
# NBA summary pieces
nb = get(f"{S}/basketball/nba/scoreboard")
if nb.get("events"):
    ev = nb["events"][0]; s2 = get(f"{S}/basketball/nba/summary?event={ev['id']}")
    print("NBA SUM keys", list(s2.keys()), "ats", bool(s2.get("againstTheSpread")), "pred", s2.get("predictor"))
    print("NBA SB ODDS", json.dumps(strip((ev["competitions"][0].get("odds") or [{}])[0]))[:600])
for lg, path, season in [("nba", "basketball/leagues/nba", 2027), ("ncaab", "basketball/leagues/mens-college-basketball", 2027), ("ncaaf", "football/leagues/college-football", 2026)]:
    pi = get(f"{C}/{path}/seasons/{season}/powerindex?limit=3")
    print("PI", lg, pi.get("count"), json.dumps(strip(pi.get("items", [{}])[0]))[:500])

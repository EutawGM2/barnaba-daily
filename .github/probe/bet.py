import json, urllib.request
UA = {"User-Agent": "BarnabaDaily/1.0 (personal news app)"}
def get(u):
    try: return json.loads(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60).read())
    except Exception as ex: print("ERR", u[:140], ex); return {}
C = "https://sports.core.api.espn.com/v2/sports"
r = get(f"{C}/football/leagues/nfl/seasons/2026/types/2/teams/33/odds-records")
for it in r.get("items", []):
    print("T", it["type"], it["displayName"], [(s["type"], s["displayValue"]) for s in it["stats"]])
# league team list for NFL & ncaab sizes
t = get(f"{C}/basketball/leagues/mens-college-basketball/seasons/2027/teams?limit=1")
print("NCAAB teams", t.get("count"))
t = get(f"{C}/football/leagues/college-football/seasons/2026/teams?limit=1")
print("NCAAF teams", t.get("count"))
# site api teams list
s = get("https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams")
print("SITE teams", len(s["sports"][0]["leagues"][0]["teams"]))
# timing check: postseason type 3 for nfl? none yet

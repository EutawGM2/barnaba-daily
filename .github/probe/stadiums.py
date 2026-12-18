import json, math, time, urllib.parse, urllib.request, socket
_gai = socket.getaddrinfo
socket.getaddrinfo = lambda h, *a, **k: [x for x in _gai(h, *a, **k) if x[0] == socket.AF_INET] or _gai(h, *a, **k)
OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://overpass.private.coffee/api/interpreter"]
def overpass(q):
    last = None
    for u in OVERPASS:
        try:
            return get(u, data=urllib.parse.urlencode({"data": q}).encode())
        except Exception as ex:
            last = ex
    raise last
UA = {"User-Agent": "barnaba-daily-stadium-table/1.0 (personal app; one-time build)"}
def get(url, data=None):
    req = urllib.request.Request(url, data=data, headers=UA)
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.loads(r.read())
ESPN = "https://site.api.espn.com/apis/site/v2/sports"
venues = {}
def collect(path, params):
    try:
        d = get(f"{ESPN}/{path}/scoreboard?{params}")
    except Exception as ex:
        print("ESPNERR", path, params, ex); return
    for e in d.get("events", []):
        c = e["competitions"][0]; v = c.get("venue") or {}
        if not v.get("fullName"): continue
        a = v.get("address") or {}
        home = next((t["team"]["displayName"] for t in c["competitors"] if t.get("homeAway") == "home"), "")
        venues.setdefault((path, v["fullName"]), {"name": v["fullName"], "city": a.get("city"), "state": a.get("state"), "indoor": v.get("indoor"), "home": home, "id": v.get("id")})
for wk in range(1, 19):
    collect("football/nfl", f"week={wk}&seasontype=2")
for start in ["20260601", "20260605", "20260609", "20260613", "20260617", "20260621", "20260625", "20260701", "20260710"]:
    collect("baseball/mlb", f"dates={start}&limit=300")
print("VENUES", len(venues), "ESPN venue keys sample:", json.dumps(next(iter(venues.values()))))
def bearing(a, b):
    la1, lo1, la2, lo2 = map(math.radians, [a[0], a[1], b[0], b[1]])
    y = math.sin(lo2 - lo1) * math.cos(la2); x = math.cos(la1) * math.sin(la2) - math.sin(la1) * math.cos(la2) * math.cos(lo2 - lo1)
    return (math.degrees(math.atan2(y, x)) + 360) % 360
def dist(a, b):
    dy = (a[0] - b[0]) * 111320; dx = (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])); return math.hypot(dx, dy)
def area(pts):
    c = pts[0]; xy = [((p[1] - c[1]) * 111320 * math.cos(math.radians(c[0])), (p[0] - c[0]) * 111320) for p in pts]
    return abs(sum(xy[i][0] * xy[i - 1][1] - xy[i - 1][0] * xy[i][1] for i in range(len(xy)))) / 2
out = {}
geo = {}
for (path, name), v in venues.items():
    if "baseball" not in path: continue
    q = f"{name}, {v['city'] or ''} {v['state'] or ''}"
    try:
        g = get("https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode({"q": q, "format": "json", "limit": 1})); time.sleep(1.1)
        if not g:
            g = get("https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode({"q": name, "format": "json", "limit": 1})); time.sleep(1.1)
        if not g: print("NOGEO", name); continue
        geo[(path, name)] = (float(g[0]["lat"]), float(g[0]["lon"]))
    except Exception as ex:
        print("GEOERR", name, ex)
print("GEOCODED", len(geo), flush=True)
MISSING = {"Oriole Park at Camden Yards", "Wrigley Field", "Busch Stadium", "Target Field", "Angel Stadium", "Citi Field", "Dodger Stadium", "Fenway Park", "Comerica Park", "Rate Field", "T-Mobile Park", "Chase Field", "Globe Life Field", "loanDepot park", "Truist Park"}
for (path, name), (lat, lon) in geo.items():
    if name not in MISSING: continue
    q = f'[out:json][timeout:90];nwr(around:650,{lat},{lon})["leisure"="pitch"];out geom;'
    try:
        o = overpass(q); time.sleep(3)
    except Exception as ex:
        print("OVERR", name, ex, flush=True); time.sleep(10); continue
    ways = []
    for e in o.get("elements", []):
        if e.get("geometry"): ways.append([[round(n["lat"], 6), round(n["lon"], 6)] for n in e["geometry"]])
        elif e.get("members"):
            pts = [[round(n["lat"], 6), round(n["lon"], 6)] for m in e["members"] if m.get("role") in ("outer", "") and m.get("geometry") for n in m["geometry"]]
            if pts: ways.append(pts)
    ways = [w for w in ways if len(w) >= 4 and area([tuple(x) for x in w]) > 6000]
    print("RAW", json.dumps({"name": name, "league": "mlb", "geo": [lat, lon], "ways": ways}), flush=True)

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
pitches = {}
for sport, key in [("baseball", "baseball/mlb")]:
    pts = [ll for (pa, _), ll in geo.items() if pa == key]
    union = "".join(f'way(around:450,{la},{lo})["leisure"="pitch"]["sport"~"{sport}"];' for la, lo in pts)
    try:
        o = overpass(f"[out:json][timeout:240];({union});out geom;")
        ways = [[(n["lat"], n["lon"]) for n in w["geometry"]] for w in o.get("elements", []) if w.get("geometry")]
        pitches[key] = [w[:-1] if w[0] == w[-1] else w for w in ways if len(w) >= 4]
        print("PITCHES", key, len(pitches[key]), flush=True)
    except Exception as ex:
        print("OVERR", key, ex, flush=True); pitches[key] = []
for (path, name), (lat, lon) in geo.items():
    v = venues[(path, name)]
    sport = "american_football" if "football" in path else "baseball"
    rec = {"lat": round(lat, 4), "lon": round(lon, 4), "city": v["city"], "state": v["state"], "indoor": v["indoor"], "home": v["home"], "league": "nfl" if "football" in path else "mlb"}
    near = [w for w in pitches.get(path, []) if dist((lat, lon), (sum(p[0] for p in w) / len(w), sum(p[1] for p in w) / len(w))) < 500]
    if near:
        w = max(near, key=area)
        print("RAW", json.dumps({"name": name, "league": rec["league"], "indoor": v["indoor"], "home": v["home"], "ways": [[[round(x, 6), round(y, 6)] for x, y in ww] for ww in near]}), flush=True)
        cen = (sum(p[0] for p in w) / len(w), sum(p[1] for p in w) / len(w))
        rec["lat"], rec["lon"] = round(cen[0], 4), round(cen[1], 4)
        if sport == "american_football":
            # long axis: bearing of the longest side
            sides = [(dist(w[i], w[(i + 1) % len(w)]), bearing(w[i], w[(i + 1) % len(w)])) for i in range(len(w))]
            rec["axis"] = round(max(sides)[1] % 180)
        else:
            best = None
            n = len(w)
            for i in range(n):
                p, a, b = w[i], w[i - 1], w[(i + 1) % n]
                la, lb = dist(p, a), dist(p, b)
                if la < 60 or lb < 60: continue
                ang = (bearing(p, b) - bearing(p, a) + 360) % 360
                ang = min(ang, 360 - ang)
                if 75 <= ang <= 105:
                    score = abs(ang - 90) - (la + lb) / 100
                    if best is None or score < best[0]: best = (score, i, ang)
            if best:
                p = w[best[1]]
                rec["cf"] = round(bearing(p, cen))
                rec["plate"] = [round(p[0], 5), round(p[1], 5)]
    out[name] = rec
    print("OK", name, json.dumps(rec), flush=True)
print("TABLE " + json.dumps(out))

import json, socket, time, urllib.parse, urllib.request
_gai = socket.getaddrinfo
socket.getaddrinfo = lambda h, *a, **k: [x for x in _gai(h, *a, **k) if x[0] == socket.AF_INET] or _gai(h, *a, **k)
UA = {"User-Agent": "barnaba-daily-build/1.0 (personal app; one-time check)", "Origin": "https://barnaba-daily.nfl-betting-hq.workers.dev"}
def get(u, data=None, raw=False):
    r = urllib.request.urlopen(urllib.request.Request(u, data=data, headers=UA), timeout=120)
    b = r.read(); return (r, b) if raw else json.loads(b)
for name, u in [("osm-de", "https://routing.openstreetmap.de/routed-car/route/v1/driving/-76.55,39.07;-75.55,39.74?overview=full&geometries=geojson&annotations=duration&steps=true"),
                ("osrm-demo", "https://router.project-osrm.org/route/v1/driving/-76.55,39.07;-75.55,39.74?overview=full&geometries=geojson&annotations=duration")]:
    try:
        r, b = get(u, raw=True); j = json.loads(b); rt = j["routes"][0]
        print("ROUTE", name, r.status, r.headers.get("access-control-allow-origin"), round(rt["duration"] / 60), "min", round(rt["distance"] / 1609), "mi", len(rt["geometry"]["coordinates"]), "pts",
              "ann" if rt["legs"][0].get("annotation") else "no-ann", "steps", len(rt["legs"][0].get("steps", [])), [s.get("ref") or s.get("name") for s in rt["legs"][0].get("steps", [])][:12])
    except Exception as ex:
        print("ROUTE", name, "ERR", ex)
for u in ["https://md511.maryland.gov/", "https://deldot.gov/map/", "https://www.511pa.com/", "https://www.511virginia.org/", "https://511nj.org/", "https://mdta.maryland.gov/"]:
    try:
        r, b = get(u, raw=True); print("LINK", r.status, u)
    except Exception as ex:
        print("LINK ERR", u, ex)
try:
    r, b = get("https://api.weather.gov/alerts/active?point=39.29,-76.61", raw=True); print("NWS", r.status, r.headers.get("access-control-allow-origin"))
except Exception as ex: print("NWS ERR", ex)
q = '[out:json][timeout:120];node["place"~"^(city|town)$"](37.6,-78.6,40.9,-74.4);out;'
for u in ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://overpass.private.coffee/api/interpreter"]:
    try:
        o = get(u, data=urllib.parse.urlencode({"data": q}).encode()); break
    except Exception as ex: print("OVERR", u, ex); o = None
if o:
    towns = []
    for e in o["elements"]:
        t = e.get("tags", {}); n = t.get("name")
        if not n: continue
        towns.append([n, round(e["lat"], 3), round(e["lon"], 3), t.get("place"), t.get("population", ""), t.get("is_in:state_code") or t.get("addr:state", "")])
    print("TOWNS", len(towns)); print("TOWNJSON " + json.dumps(towns, ensure_ascii=False))

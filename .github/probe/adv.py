import json, time, urllib.request, concurrent.futures as cf
UA = {"User-Agent": "barnaba-daily-build/1.0 (personal app; one-time check)"}
def get(u):
    t = time.time(); b = urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=120).read(); return b, round(time.time() - t, 1)
LL = "latitude=39.07&longitude=-76.55"
for m in ["ncep_nam_conus", "nam_conus", "ncep_nam", "gfs_nam", "ncep_nam_conus_3km", "nam"]:
    try:
        b, s = get(f"https://api.open-meteo.com/v1/forecast?{LL}&models={m}&daily=temperature_2m_max&forecast_days=4")
        j = json.loads(b); print("NAM", m, [v for k, v in j["daily"].items() if k != "time"])
    except Exception as ex: print("NAM", m, "ERR", str(ex)[:120])
def chunk(a, z):
    return get(f"https://archive-api.open-meteo.com/v1/archive?{LL}&start_date={a}&end_date={z}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum&temperature_unit=fahrenheit&precipitation_unit=inch&timezone=America%2FNew_York")
t = time.time()
spans = [(f"{y}-01-01", f"{y+9}-12-31") for y in range(1940, 2020, 10)] + [("2020-01-01", "2026-12-12")]
with cf.ThreadPoolExecutor(9) as ex:
    res = list(ex.map(lambda s: chunk(*s), spans))
print("ARCH parallel", round(time.time() - t, 1), "s", [r[1] for r in res], sum(len(r[0]) for r in res))
b, s = get(f"https://archive-api.open-meteo.com/v1/archive?{LL}&start_date=1991-01-01&end_date=2020-12-31&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum&temperature_unit=fahrenheit&precipitation_unit=inch&timezone=America%2FNew_York")
print("ARCH normals 30y", s, "s", len(b))
j = json.loads(chunk("2016-01-01", "2016-01-31")[0]); print("BLIZZ2016", list(zip(j["daily"]["time"], j["daily"]["snowfall_sum"]))[20:26])

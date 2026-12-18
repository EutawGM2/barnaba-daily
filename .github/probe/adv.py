import json, time, urllib.request
UA = {"User-Agent": "barnaba-daily-build/1.0 (personal app; one-time check)", "Origin": "https://barnaba-daily.nfl-betting-hq.workers.dev"}
def get(u, h=None):
    t = time.time(); r = urllib.request.urlopen(urllib.request.Request(u, headers={**UA, **(h or {})}), timeout=120); b = r.read()
    return r, b, round(time.time() - t, 1)
LL = "latitude=39.07&longitude=-76.55"
U = "temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FNew_York"
MODELS = "gfs_seamless,ecmwf_ifs025,icon_seamless,gfs_hrrr,ncep_nam_conus,ncep_nbm_conus,ecmwf_aifs025_single,gem_seamless,ukmo_seamless"
tests = {
 "fc-models": f"https://api.open-meteo.com/v1/forecast?{LL}&{U}&forecast_days=10&models={MODELS}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum&hourly=precipitation",
 "prev-runs": f"https://previous-runs-api.open-meteo.com/v1/forecast?{LL}&{U}&past_days=31&forecast_days=1&models=gfs_seamless,ecmwf_ifs025,icon_seamless,gfs_hrrr,ncep_nam_conus,ncep_nbm_conus&hourly=temperature_2m,temperature_2m_previous_day1,temperature_2m_previous_day3,precipitation_previous_day1",
 "hist-fc": f"https://historical-forecast-api.open-meteo.com/v1/forecast?{LL}&{U}&start_date=2026-11-15&end_date=2026-12-17&daily=temperature_2m_max,temperature_2m_min,precipitation_sum",
 "archive-1940": f"https://archive-api.open-meteo.com/v1/archive?{LL}&{U}&start_date=1940-01-01&end_date=2026-12-12&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum",
 "usdm": "https://usdmdataservices.unl.edu/api/CountyStatistics/GetDroughtSeverityStatisticsByAreaPercent?aoi=24003&startdate=11/1/2026&enddate=12/18/2026&statisticsType=1",
 "nws-grid": "https://api.weather.gov/points/39.07,-76.55",
}
for k, u in tests.items():
    try:
        r, b, s = get(u, {"Accept": "application/json"})
        txt = b.decode("utf-8", "replace")
        print("T", k, r.status, s, "s", len(b), "bytes cors=", r.headers.get("access-control-allow-origin"))
        try:
            j = json.loads(txt)
            if isinstance(j, dict):
                for part in ("daily", "hourly"):
                    if part in j:
                        keys = list(j[part].keys())
                        print("  ", part, len(keys), keys[:60])
                        for kk in keys[1:]:
                            v = j[part][kk]; nn = sum(1 for x in v if x is not None)
                            if k != "archive-1940" or kk.endswith("max"): print("    ", kk, "non-null", nn, "of", len(v), "sample", [x for x in v if x is not None][:3])
                if k == "nws-grid": print("  ", json.dumps(j["properties"].get("forecastGridData")), j["properties"].get("county"))
            else: print("  ", txt[:600])
        except Exception: print("  ", txt[:600])
    except Exception as ex:
        print("T", k, "ERR", ex)
try:
    r, b, s = get("https://api.weather.gov/gridpoints/LWX/112,74", {"Accept": "application/geo+json"})
    j = json.loads(b); p = j["properties"]; print("GRID", s, [k for k in p if isinstance(p[k], dict) and "values" in p[k]][:60])
    for k in ("maxTemperature", "quantitativePrecipitation", "snowfallAmount"): print("  ", k, p[k].get("uom"), p[k]["values"][:3])
except Exception as ex: print("GRID ERR", ex)

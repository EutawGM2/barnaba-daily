"""Air-quality forecasts for the Weather tab's Allergy & Air outlook.

Read from AirNow's public reporting-area file (files.airnowtech.org, free, no key). For Metro Baltimore it holds the
Maryland Department of the Environment's own daily forecast for the next few days, yesterday's reading, and the
forecaster's discussion. The file covers the whole country (about 1 MB), so the ingest job reads it, keeps the
Mid-Atlantic areas, and stores a small copy in KV ("air"), only when the forecast has changed. The phone picks the
area nearest the Weather tab's place.

Pollen isn't here: no free US pollen feed exists, so the phone estimates it from the season and the forecast
(see public/wxair.js).
"""
from __future__ import annotations

import html
import re
from datetime import datetime
from zoneinfo import ZoneInfo

import requests

NY = ZoneInfo("America/New_York")
UA = "BarnabaDaily/1.0 (personal news app; github.com/EutawGM2/barnaba-daily)"
URL = "https://files.airnowtech.org/airnow/today/reportingarea.dat"
STATES = {"MD", "DC", "DE", "VA", "PA", "NJ", "WV"}
KEY = "air"


def _date(s: str) -> str | None:
    try:
        return datetime.strptime(s.strip(), "%m/%d/%y").date().isoformat()
    except ValueError:
        return None


def _num(s: str):
    try:
        return int(s)
    except ValueError:
        return None


def _discussion(s: str) -> str:
    s = re.sub(r"For the latest air quality information.*?(</a>|$)\.?", "", s, flags=re.I | re.S)
    s = html.unescape(re.sub(r"<[^>]+>", "", s))
    return re.sub(r"\s+", " ", s).strip()[:1500]


def collect() -> tuple[dict | None, str]:
    try:
        r = requests.get(URL, timeout=40, headers={"User-Agent": UA})
        r.raise_for_status()
    except Exception as ex:  # noqa: BLE001
        return None, f"AirNow failed: {ex}"
    today = datetime.now(NY).date().isoformat()
    areas: dict[str, dict] = {}
    for line in r.text.splitlines():
        f = line.split("|")
        if len(f) < 17 or f[8] not in STATES or f[5] not in ("F", "Y"):
            continue
        name = f"{f[7]}, {f[8]}"
        a = areas.setdefault(name, {"name": f[7], "state": f[8], "lat": float(f[9] or 0), "lon": float(f[10] or 0),
                                    "source": f[16].strip(), "days": {}, "yesterday": None, "discussion": "", "issued": None})
        day = _date(f[1])
        item = {"pollutant": f[11], "aqi": _num(f[12]), "cat": f[13], "action": f[14].strip().lower() == "yes"}
        if f[5] == "Y":
            if f[6] == "Y":
                a["yesterday"] = {"date": day, **item}
            continue
        if not day or day < today:
            continue
        d = a["days"].setdefault(day, {"date": day, "main": None, "others": []})
        if f[6] == "Y" and not d["main"]:
            d["main"] = item
        else:
            d["others"].append(item)
        if f[15].strip() and not a["discussion"]:
            a["discussion"] = _discussion(f[15])
        a["issued"] = _date(f[0]) or a["issued"]
    out = []
    for a in areas.values():
        days = []
        for d in sorted(a["days"].values(), key=lambda x: x["date"]):
            if not d["main"] and d["others"]:
                d["main"] = d["others"].pop(0)
            if d["main"]:
                days.append({"date": d["date"], **d["main"], "others": d["others"]})
        if days or a["yesterday"]:
            out.append({**a, "days": days})
    out.sort(key=lambda a: (a["state"], a["name"]))
    n = sum(1 for a in out if a["days"])
    return {"areas": out, "source": "AirNow (EPA) with state and local forecasters"}, f"{len(out)} areas, {n} with forecasts"


def refresh(kv) -> str:
    data, report = collect()
    if not data or not data["areas"]:
        return f"Air quality not updated ({report})"
    old = kv.get(KEY) or {}
    if old.get("areas") == data["areas"]:
        return f"Air quality unchanged ({report})"
    kv.put(KEY, {**data, "fetched_at": int(datetime.now(NY).timestamp())}, ttl=4 * 86400)
    return f"Air quality saved ({report})"

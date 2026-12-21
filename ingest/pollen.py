"""Air quality and pollen outlook for the Weather tab (source check)."""
from __future__ import annotations
import requests

UA = "BarnabaDaily/1.0 (personal news app; github.com/EutawGM2/barnaba-daily)"
LAT, LON = 39.0737, -76.5452  # Severna Park, MD


def probe() -> list[str]:
    out = []
    try:
        r = requests.get("https://files.airnowtech.org/airnow/today/reportingarea.dat", timeout=30, headers={"User-Agent": UA})
        rows = [l for l in r.text.splitlines() if "|Baltimore|" in l or "|Annapolis|" in l or "|Washington DC|" in l]
        out.append(f"AirNow reporting areas: HTTP {r.status_code}, {len(r.text)} bytes :: " + " ## ".join(rows[:14]))
    except Exception as e:  # noqa: BLE001
        out.append(f"AirNow reporting areas: failed {e}")
    try:
        r = requests.get(f"https://air-quality-api.open-meteo.com/v1/air-quality?latitude={LAT}&longitude={LON}"
                         "&hourly=grass_pollen,ragweed_pollen,birch_pollen&forecast_days=1&timezone=America%2FNew_York",
                         timeout=20, headers={"User-Agent": UA})
        out.append(f"Open-Meteo pollen: HTTP {r.status_code} :: {r.text[:400]}")
    except Exception as e:  # noqa: BLE001
        out.append(f"Open-Meteo pollen: failed {e}")
    return out

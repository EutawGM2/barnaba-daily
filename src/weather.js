// Weather for the Front Page: Open-Meteo forecasts (free, no key) and National Weather Service alerts (free, US).
// The Worker's cron refreshes it every 30 minutes into KV; the location is a setting (default Severna Park, MD),
// or the phone's location when "Use my current location" is tapped in Settings.

const DEFAULT_PLACE = { name: 'Severna Park, MD', lat: 39.0704, lon: -76.5452 };
const NWS_UA = 'BarnabaDaily/1.0 (personal news app; github.com/EutawGM2/barnaba-daily)';
const STATES = {
  Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT', Delaware: 'DE',
  'District of Columbia': 'DC', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL', Indiana: 'IN', Iowa: 'IA',
  Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME', Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN',
  Mississippi: 'MS', Missouri: 'MO', Montana: 'MT', Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ',
  'New Mexico': 'NM', 'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR',
  Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', Tennessee: 'TN', Texas: 'TX', Utah: 'UT',
  Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY',
};

// WMO weather codes → words.
export function describe(code) {
  if (code === 0) return 'Clear';
  if (code === 1) return 'Mostly clear';
  if (code === 2) return 'Partly cloudy';
  if (code === 3) return 'Cloudy';
  if (code === 45 || code === 48) return 'Fog';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if (code === 66 || code === 67) return 'Freezing rain';
  if (code >= 61 && code <= 65) return code === 65 ? 'Heavy rain' : 'Rain';
  if (code >= 71 && code <= 77) return code === 75 ? 'Heavy snow' : 'Snow';
  if (code >= 80 && code <= 82) return 'Showers';
  if (code === 85 || code === 86) return 'Snow showers';
  if (code >= 95) return 'Thunderstorms';
  return '';
}

export async function getPlace(env) {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'weather_place'").first();
  try { return r ? { ...DEFAULT_PLACE, ...JSON.parse(r.value) } : DEFAULT_PLACE; } catch { return DEFAULT_PLACE; }
}

export async function setPlace(env, p) {
  const lat = Number(p.lat), lon = Number(p.lon);
  const name = String(p.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!name || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return null;
  const place = { name, lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4 };
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('weather_place', ?)").bind(JSON.stringify(place)).run();
  return place;
}

// The phone's location → a town name, from the National Weather Service (US only; elsewhere "Your location").
export async function nameForPoint(lat, lon) {
  try {
    const res = await fetch(`https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}`, {
      headers: { 'user-agent': NWS_UA, accept: 'application/geo+json' }, signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const p = (await res.json()).properties?.relativeLocation?.properties;
      if (p && p.city) return `${p.city}, ${p.state}`;
    }
  } catch { /* fall through */ }
  return 'Your location';
}

export async function searchPlaces(q) {
  const u = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`;
  const res = await fetch(u, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) return [];
  const j = await res.json();
  return (j.results || []).map((r) => {
    const region = r.country_code === 'US' ? (STATES[r.admin1] || r.admin1) : r.country;
    return { name: [r.name, region].filter(Boolean).join(', '), detail: [r.admin2, r.admin1, r.country].filter(Boolean).join(', '),
      lat: r.latitude, lon: r.longitude };
  });
}

export async function getWeather(env) {
  const place = await getPlace(env);
  const params = new URLSearchParams({
    latitude: place.lat, longitude: place.lon,
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day',
    hourly: 'temperature_2m,precipitation_probability,weather_code,is_day',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset',
    temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', timezone: 'America/New_York', forecast_days: '4', forecast_hours: '13',
  });
  const [fc, al] = await Promise.allSettled([
    fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: AbortSignal.timeout(10000) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Open-Meteo HTTP ${r.status}`)))),
    fetch(`https://api.weather.gov/alerts/active?point=${place.lat},${place.lon}`, {
      headers: { 'user-agent': NWS_UA, accept: 'application/geo+json' }, signal: AbortSignal.timeout(10000),
    }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`NWS HTTP ${r.status}`)))),
  ]);
  const errors = [];
  const out = { place: place.name };
  if (fc.status === 'fulfilled') {
    const f = fc.value;
    const c = f.current || {};
    const d = f.daily || {};
    const h = f.hourly || {};
    const r0 = (x) => (typeof x === 'number' ? Math.round(x) : null);
    out.current = { temp: r0(c.temperature_2m), feels: r0(c.apparent_temperature), code: c.weather_code,
      text: describe(c.weather_code), wind: r0(c.wind_speed_10m), day: c.is_day === 1 };
    out.days = (d.time || []).map((t, i) => ({
      date: t, hi: r0(d.temperature_2m_max[i]), lo: r0(d.temperature_2m_min[i]), pop: d.precipitation_probability_max?.[i] ?? null,
      code: d.weather_code[i], text: describe(d.weather_code[i]), sunrise: d.sunrise?.[i], sunset: d.sunset?.[i],
    }));
    // Every third hour for the next 12 hours.
    out.hours = (h.time || []).map((t, i) => ({ time: t, temp: r0(h.temperature_2m[i]), pop: h.precipitation_probability?.[i] ?? null,
      code: h.weather_code[i], day: h.is_day?.[i] === 1 })).filter((_, i) => i > 0 && i % 3 === 0).slice(0, 4);
  } else errors.push(String(fc.reason && fc.reason.message));
  if (al.status === 'fulfilled') {
    out.alerts = (al.value.features || []).map((x) => x.properties || {})
      .filter((p) => p.status === 'Actual' && p.messageType !== 'Cancel')
      .map((p) => ({ event: p.event, headline: (p.headline || '').slice(0, 200), severity: p.severity, ends: p.ends || p.expires }))
      .slice(0, 3);
  } else {
    out.alerts = [];
    errors.push(String(al.reason && al.reason.message));
  }
  out.errors = errors;
  return out;
}

// Barnaba Daily: the Sports Desk's Weather page (it began on the Weather tab). Plain JavaScript, no build step.
// Games come from the app's own ESPN scoreboard proxy; the weather for every outdoor game comes from Open-Meteo
// (one request for all the stadiums at once), straight from the phone, free and with no key.
// Stadium positions and which way each field points were measured once from OpenStreetMap (see STADIUMS).
// Golf courses are picked in the app and kept in D1 with the other weather settings, never in this file.
(() => {
  'use strict';

  const W = () => window.BDWeather.H;
  const M = () => window.BDWxMore;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const getJson = (u, opts) => fetch(u, opts).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));
  const OM = 'temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch';
  const HOURLY = 'temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,precipitation_probability,precipitation,snowfall,'
    + 'weather_code,cloud_cover,wind_speed_10m,wind_gusts_10m,wind_direction_10m,surface_pressure,cape';

  // ======================================================================== stadiums
  // name → [lat, lon, field bearing, roof]. NFL bearing: the line between the end zones (0–179°), from the smallest
  // rectangle around each OpenStreetMap field outline.
  // MLB bearing: from home plate toward center field, from the outline's line of symmetry (Camden Yards checked by hand).
  // null = the outline was missing or unclear. Roof: 'open', 'dome' (fixed) or 'retract'.
  const STADIUMS = {
    "AT&T Stadium": [32.7478, -97.0928, 69, 'retract'],
    "Acrisure Stadium": [40.4468, -80.0158, 155, 'open'],
    "Allegiant Stadium": [36.0887, -115.1845, 25, 'dome'],
    "American Family Field": [43.0282, -87.9713, 129, 'retract'],
    "Angel Stadium": [33.8003, -117.8817, null, 'open'],
    "Arrowhead Stadium": [39.0489, -94.484, 137, 'open'],
    "Bank of America Stadium": [35.2258, -80.8528, 140, 'open'],
    "Busch Stadium": [38.6225, -90.193, 63, 'open'],
    "Caesars Superdome": [29.951, -90.0823, null, 'dome'],
    "Chase Field": [33.4453, -112.0668, null, 'retract'],
    "Citi Field": [40.757, -73.8458, null, 'open'],
    "Citizens Bank Park": [39.9061, -75.1666, 10, 'open'],
    "Comerica Park": [42.339, -83.0488, 152, 'open'],
    "Coors Field": [39.7561, -104.9941, 5, 'open'],
    "Daikin Park": [29.7572, -95.3555, 345, 'retract'],
    "Dodger Stadium": [34.0738, -118.2401, 27, 'open'],
    "Empower Field at Mile High": [39.7439, -105.0201, 0, 'open'],
    "Estadio Banorte": [19.303, -99.1505, null, 'open'],
    "EverBank Stadium": [30.3239, -81.6374, 16, 'open'],
    "Fenway Park": [42.3464, -71.0974, null, 'open'],
    "Ford Field": [42.34, -83.0456, null, 'dome'],
    "Gillette Stadium": [42.0909, -71.2644, 162, 'open'],
    "Globe Life Field": [32.7476, -97.0841, null, 'retract'],
    "Great American Ball Park": [39.0972, -84.5066, 123, 'open'],
    "Hard Rock Stadium": [25.9579, -80.2388, 122, 'open'],
    "Highmark Stadium": [42.7729, -78.7922, 168, 'open'],
    "Huntington Bank Field": [41.506, -81.6996, 56, 'open'],
    "Kauffman Stadium": [39.0516, -94.4803, 46, 'open'],
    "Lambeau Field": [44.5013, -88.0622, 180, 'open'],
    "Las Vegas Ballpark": [36.1529, -115.3293, 43, 'open'],
    "Levi's Stadium": [37.4032, -121.9698, 152, 'open'],
    "Lincoln Financial Field": [39.9008, -75.1675, 171, 'open'],
    "Lucas Oil Stadium": [39.7591, -86.1638, null, 'retract'],
    "Lumen Field": [47.5952, -122.3316, 0, 'open'],
    "M&T Bank Stadium": [39.278, -76.6227, 110, 'open'],
    "Maracanã Stadium": [-22.9122, -43.2312, null, 'open'],
    "Melbourne Cricket Ground": [-37.8199, 144.9832, null, 'open'],
    "Mercedes-Benz Stadium": [33.7554, -84.4008, null, 'retract'],
    "MetLife Stadium": [40.8135, -74.0744, 167, 'open'],
    "Nationals Park": [38.8728, -77.0076, 29, 'open'],
    "Nissan Stadium": [36.1665, -86.7713, 156, 'open'],
    "Northwest Stadium": [38.9077, -76.8645, 119, 'open'],
    "Oracle Park": [37.7784, -122.3896, 85, 'open'],
    "Oriole Park at Camden Yards": [39.2838, -76.6218, 33, 'open'],
    "PNC Park": [40.4469, -80.0056, 116, 'open'],
    "Paycor Stadium": [39.0954, -84.516, 142, 'open'],
    "Petco Park": [32.7075, -117.157, 0, 'open'],
    "Progressive Field": [41.4958, -81.6853, 359, 'open'],
    "Rate Field": [41.8335, -87.6337, null, 'open'],
    "Raymond James Stadium": [27.976, -82.5034, 180, 'open'],
    "Reliant Stadium": [29.6871, -95.4145, 178, 'retract'],
    "Rogers Centre": [43.6418, -79.3893, 348, 'retract'],
    "Santiago Bernabéu": [40.4524, -3.6907, null, 'retract'],
    "SoFi Stadium": [33.9517, -118.3403, null, 'dome'],
    "Soldier Field": [41.8623, -87.6167, 176, 'open'],
    "Stade de France": [48.9245, 2.3601, null, 'open'],
    "State Farm Stadium": [33.5259, -112.2612, 148, 'retract'],
    "Sutter Health Park": [38.5806, -121.5136, 46, 'open'],
    "T-Mobile Park": [47.5914, -122.3325, null, 'retract'],
    "Target Field": [44.9817, -93.2779, null, 'open'],
    "Tottenham Hotspur Stadium": [51.6042, -0.0663, null, 'open'],
    "Tropicana Field": [27.764, -82.6521, 312, 'dome'],
    "Truist Park": [33.8909, -84.4678, 159, 'open'],
    "U.S. Bank Stadium": [44.975, -93.2599, null, 'dome'],
    "Wembley Stadium": [51.5561, -0.2796, null, 'open'],
    "Wrigley Field": [41.9484, -87.6552, 38, 'open'],
    "Yankee Stadium": [40.8297, -73.9262, 74, 'open'],
    "loanDepot park": [25.7781, -80.2196, null, 'retract'],
  };
  // Retractable roofs and fixed domes by name, in case the measured table misses one.
  const RETRACT = /AT&T Stadium|NRG Stadium|Lucas Oil|State Farm Stadium|Mercedes-Benz Stadium|Chase Field|Daikin Park|Minute Maid|Rogers Centre|T-Mobile Park|American Family Field|loanDepot|Globe Life Field/i;
  const DOME = /Caesars Superdome|Ford Field|U\.S\. Bank Stadium|Allegiant Stadium|SoFi Stadium|Tropicana Field|Alamodome|Carrier Dome|JMA Wireless Dome|Dome at America|Superdome/i;
  function roofOf(v, s) {
    if (s && s[3]) return s[3];
    if (RETRACT.test(v.fullName || '')) return 'retract';
    if (DOME.test(v.fullName || '')) return 'dome';
    return v.indoor ? 'dome' : 'open';
  }

  // ======================================================================== weather math
  // Air density from temperature, dew point and station pressure (kg/m³). A typical 70°F, sea-level, 50%-humid day is about 1.194.
  const TYPICAL = 1.194;
  function density(tF, dF, hPa) {
    const T = (tF - 32) / 1.8 + 273.15, Td = (dF - 32) / 1.8;
    const pv = 6.1078 * 10 ** ((7.5 * Td) / (Td + 237.3)) * 100, p = hPa * 100;
    return (p - pv) / (287.05 * T) + pv / (461.5 * T);
  }
  const norm = (a) => ((a % 360) + 540) % 360 - 180; // -180..180
  const SIDE = (d) => (Math.abs(d) <= 22.5 ? 'center field' : d < 0 ? (d < -67.5 ? 'the left-field line' : 'left-center') : (d > 67.5 ? 'the right-field line' : 'right-center'));

  // Baseball: which way the wind blows relative to the outfield, plus the push toward left, center and right.
  function mlbWind(cf, from, mph) {
    const toward = (from + 180) % 360;
    const d = norm(toward - cf);
    const part = (b) => Math.round(mph * Math.cos(((toward - b) * Math.PI) / 180)) || 0;
    const parts = { lf: part(cf - 45), cf: part(cf), rf: part(cf + 45) };
    let text;
    if (mph < 4) text = 'Calm';
    else if (Math.abs(d) <= 67.5) text = `Blowing out toward ${SIDE(d)}`;
    else if (Math.abs(d) >= 112.5) text = `Blowing in from ${SIDE(norm(from - cf))}`;
    else text = d > 0 ? 'Blowing across, left field to right field' : 'Blowing across, right field to left field';
    return { text, parts, out: parts.cf };
  }
  // Football: how much of the wind runs end zone to end zone, and how much crosses the field.
  function nflWind(axis, from, mph) {
    const d = norm(from - axis);
    const along = Math.round(Math.abs(mph * Math.cos((d * Math.PI) / 180))), cross = Math.round(Math.abs(mph * Math.sin((d * Math.PI) / 180)));
    const toward = (from + 180) % 360;
    const end = W().compass(Math.abs(norm(toward - axis)) < 90 ? axis : (axis + 180) % 360);
    let text;
    if (mph < 4) text = 'Calm';
    else if (along >= cross * 1.7) text = `End zone to end zone, toward the ${end} end`;
    else if (cross >= along * 1.7) text = 'A crosswind, sideline to sideline';
    else text = `Quartering, toward the ${end} end`;
    return { text, along, cross };
  }

  const rainWord = (inPerHr) => (inPerHr >= 0.3 ? 'heavy rain' : inPerHr >= 0.1 ? 'moderate rain' : inPerHr >= 0.01 ? 'light rain' : '');
  const utcDate = (s) => new Date(/Z$|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  const etClock = (utc) => utcDate(utc).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).replace(':00', '');
  const etDay = (utc) => utcDate(utc).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' });
  const etHour = (utc) => utcDate(utc).toLocaleTimeString('en-US', { hour: 'numeric', timeZone: 'America/New_York' }).replace(' ', '').toLowerCase().replace('m', '');

  // ======================================================================== games
  const LEAGUES = [
    { k: 'nfl', name: 'NFL', len: 4, field: 'nfl' },
    { k: 'ncaaf', name: 'College Football', len: 4, field: 'nfl' },
    { k: 'mlb', name: 'MLB', len: 3, field: 'mlb' },
  ];
  const ymd = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
  async function gamesFor(lg) {
    // ESPN no longer takes date ranges: football asks for the current week (bowl season in December and January),
    // baseball asks day by day for the next three days.
    const month = new Date().getMonth();
    const qs = lg.k === 'nfl' ? ['league=nfl'] : lg.k === 'ncaaf' ? [`league=ncaaf&groups=80&limit=200${month === 11 || month === 0 ? '&seasontype=3' : ''}`]
      : [0, 1, 2].map((i) => `league=mlb&limit=200&dates=${ymd(Date.now() + i * 864e5)}`);
    const all = (await Promise.all(qs.map((q) => getJson(`/api/sports/scoreboard?${q}`)))).flatMap((d) => d.events || []);
    const seen = new Set();
    return all.filter((e) => {
      if (seen.has(e.id)) return false;
      seen.add(e.id);
      const st = e.status && e.status.type && e.status.type.state, t = Date.parse(e.date);
      return st !== 'post' && t > Date.now() - 4 * 36e5 && t < Date.now() + 8 * 864e5;
    }).map((e) => toGame(e, lg));
  }
  function toGame(e, lg) {
      const c = e.competitions[0], v = c.venue || {}, a = v.address || {};
      const team = (side) => (c.competitors || []).find((t) => t.homeAway === side) || {};
      const home = team('home').team || {}, away = team('away').team || {};
      return {
        id: `${lg.k}-${e.id}`, league: lg, date: e.date, live: ((e.status || c.status || {}).type || {}).state === 'in',
        title: `${away.shortDisplayName || away.displayName || '?'} ${c.neutralSite ? 'vs.' : 'at'} ${home.shortDisplayName || home.displayName || '?'}`,
        teams: [home.displayName, away.displayName], bowl: (c.notes && c.notes[0] && c.notes[0].headline) || '',
        venue: v.fullName || '', city: [a.city, a.state || a.country].filter(Boolean).join(', '), country: a.country || '', indoor: !!v.indoor, v,
      };
  }
  async function watched() {
    try {
      const r = await getJson('/api/watchlists');
      return [...(r.lists.nfl || []), ...(r.lists.mlb || [])].map((x) => x.toLowerCase());
    } catch { return []; }
  }
  const geoCache = (() => { try { return JSON.parse(localStorage.getItem('bd-wx-geo')) || {}; } catch { return {}; } })();
  async function placeOf(g) {
    const s = STADIUMS[g.venue];
    if (s) return { lat: s[0], lon: s[1], bearing: s[2], roof: roofOf(g.v, s) };
    const key = g.city || g.venue;
    if (!geoCache[key]) {
      const name = (g.city || '').split(',')[0];
      const r = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=5`).catch(() => ({}));
      const st = (g.city.split(', ')[1] || '').toLowerCase();
      const hit = (r.results || []).find((x) => !st || (x.admin1 || '').toLowerCase().startsWith(st) || (x.admin1_code || x.admin1 || '').toLowerCase() === st || (x.country || '').toLowerCase() === st) || (r.results || [])[0];
      if (!hit) return null;
      geoCache[key] = [Math.round(hit.latitude * 1e3) / 1e3, Math.round(hit.longitude * 1e3) / 1e3];
      try { localStorage.setItem('bd-wx-geo', JSON.stringify(geoCache)); } catch { /* full */ }
    }
    return { lat: geoCache[key][0], lon: geoCache[key][1], bearing: null, roof: roofOf(g.v, null), approx: true };
  }
  // One Open-Meteo request for many places; it answers with a list (or one object for one place).
  async function forecasts(places, extra) {
    if (!places.length) return [];
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${places.map((p) => p.lat).join(',')}&longitude=${places.map((p) => p.lon).join(',')}&${OM}&${extra}`;
    const r = await getJson(u);
    return Array.isArray(r) ? r : [r];
  }

  // ======================================================================== one game
  function gameReport(g, f, p) {
    const h = f.hourly;
    const kick = `${new Date(g.date).toISOString().slice(0, 13)}:00`;
    const k = h.time.indexOf(kick);
    if (k < 0) return { g, p, far: true };
    const hrs = []; for (let i = k; i < Math.min(h.time.length, k + g.league.len); i++) hrs.push(i);
    const at = (key, i) => h[key][i];
    const winds = hrs.map((i) => at('wind_speed_10m', i)), gusts = hrs.map((i) => at('wind_gusts_10m', i));
    const avgWind = winds.reduce((a, b) => a + b, 0) / winds.length;
    const fromDeg = (() => { // vector-average the wind direction over the game
      let x = 0, y = 0; hrs.forEach((i) => { const r = (at('wind_direction_10m', i) * Math.PI) / 180, s = at('wind_speed_10m', i); x += Math.sin(r) * s; y += Math.cos(r) * s; });
      return ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
    })();
    const rain = hrs.map((i) => at('precipitation', i) || 0), pops = hrs.map((i) => at('precipitation_probability', i) || 0);
    const snow = hrs.reduce((s, i) => s + (at('snowfall', i) || 0), 0);
    const before = h.precipitation.slice(Math.max(0, k - 24), k).reduce((s, x) => s + (x || 0), 0);
    const snowBefore = h.snowfall.slice(Math.max(0, k - 24), k).reduce((s, x) => s + (x || 0), 0);
    const thunder = hrs.some((i) => at('weather_code', i) >= 95);
    const unstable = hrs.some((i) => (at('cape', i) || 0) >= 1000 && at('precipitation_probability', i) >= 30);
    const rho = density(at('temperature_2m', k), at('dew_point_2m', k), at('surface_pressure', k));
    const elevFt = Math.round((f.elevation || 0) * 3.281);
    const r = {
      g, p, k, hrs, h, kickT: at('temperature_2m', k), feels: at('apparent_temperature', k), hum: at('relative_humidity_2m', k),
      maxWind: Math.max(...winds), maxGust: Math.max(...gusts), avgWind, fromDeg, rainTotal: rain.reduce((a, b) => a + b, 0), maxRate: Math.max(...rain),
      maxPop: Math.max(...pops), snow, before, snowBefore, thunder, unstable, rho, elevFt,
      endT: at('temperature_2m', hrs[hrs.length - 1]),
    };
    // Field
    const frozen = r.kickT <= 30;
    r.field = r.snow >= 0.5 || r.snowBefore >= 1 ? 'Snow on the field likely' : r.before >= 0.5 || r.rainTotal >= 0.3 ? 'Wet and soft, possibly sloppy'
      : r.before >= 0.1 || r.rainTotal >= 0.05 ? 'Damp' : frozen ? 'Dry, but hard and cold' : 'Dry';
    // Delay or postponement risk
    if (r.thunder) r.risk = ['critical', 'High: thunderstorms during the game mean lightning delays'];
    else if (g.league.k === 'mlb' && r.maxPop >= 70 && r.rainTotal >= 0.25) r.risk = ['critical', 'High: steady rain could delay or postpone it'];
    else if (r.unstable || (g.league.k === 'mlb' && r.maxPop >= 40 && r.rainTotal >= 0.05)) r.risk = ['warn', r.unstable ? 'Some: storms possible nearby' : 'Some: showers could bring a rain delay'];
    else if (g.league.k !== 'mlb' && (r.snow >= 2 || r.maxGust >= 50)) r.risk = ['warn', 'Some: severe snow or wind'];
    else r.risk = ['good', 'Low'];
    return r;
  }

  // Remembers what the forecast said the first time you looked (refreshed daily) and reports big changes since.
  function changes(r) {
    let all = {}; try { all = JSON.parse(localStorage.getItem('bd-wx-gamefx')) || {}; } catch { /* none */ }
    const now = { t: Math.round(r.kickT), w: Math.round(r.maxWind), gu: Math.round(r.maxGust), pop: r.maxPop, at: Date.now() };
    const base = all[r.g.id];
    const out = [];
    if (base && Date.now() - base.at > 2 * 36e5) {
      if (Math.abs(now.t - base.t) >= 5) out.push(`kickoff temperature ${now.t > base.t ? 'up' : 'down'} ${Math.abs(now.t - base.t)}° (was ${base.t}°)`);
      if (Math.abs(now.w - base.w) >= 7) out.push(`wind ${now.w > base.w ? 'up' : 'down'} to ${now.w} mph (was ${base.w})`);
      if (Math.abs(now.pop - base.pop) >= 25) out.push(`rain chance ${now.pop > base.pop ? 'up' : 'down'} to ${now.pop}% (was ${base.pop}%)`);
    }
    if (!base || Date.now() - base.at > 864e5) all[r.g.id] = base && out.length ? { ...now, at: base.at } : now;
    for (const id of Object.keys(all)) if (Date.now() - all[id].at > 10 * 864e5) delete all[id];
    try { localStorage.setItem('bd-wx-gamefx', JSON.stringify(all)); } catch { /* full */ }
    return out.length && base ? `Since ${new Date(base.at).toLocaleDateString('en-US', { weekday: 'short' })}: ${out.join('; ')}.` : '';
  }

  const ROOF = { open: 'Open air', dome: 'Indoors (fixed roof)', retract: 'Retractable roof' };
  function gameCard(r, mine) {
    const { g, p } = r;
    const tag = `${mine ? '★ ' : ''}${esc(g.title)}`;
    const when = `${etDay(g.date)} · ${etClock(g.date)} ET${g.live ? ' · <b>Live now</b>' : ''}`;
    const where = `${esc(g.venue)}${g.city ? `, ${esc(g.city)}` : ''}`;
    const head = `<h3 class="wxs-t">${tag}</h3><div class="wxs-meta">${when}${g.bowl ? ` · ${esc(g.bowl)}` : ''}<br>${where}</div>`;
    if (!p) return `<article class="wxs-game">${head}<p class="muted">Couldn’t find where this game is played.</p></article>`;
    if (p.roof === 'dome') return `<article class="wxs-game indoor">${head}<p class="wxs-roof">🏟️ ${ROOF.dome}: the weather won’t matter.</p></article>`;
    if (r.far) return `<article class="wxs-game">${head}<p class="muted">The hour-by-hour forecast reaches this game closer to the day.</p></article>`;
    const H = W();
    const roofNote = p.roof === 'retract' ? `<p class="wxs-roof">🏟️ Retractable roof: the team decides near game time. ${r.thunder || r.maxPop >= 40 || r.kickT < 50 || r.kickT > 88 ? 'Expect it closed.' : 'This is the weather if it’s open.'}</p>` : '';
    const sky = H.describe(r.h.weather_code[r.k]);
    const rows = r.hrs.map((i) => `<tr><th scope="row">${etHour(r.h.time[i])}</th><td>${H.glyph(r.h.weather_code[i])} ${H.deg(r.h.temperature_2m[i])}</td>
      <td>${r.h.precipitation_probability[i] ?? 0}%${r.h.precipitation[i] >= 0.01 ? ` · ${esc(rainWord(r.h.precipitation[i]))}` : ''}</td>
      <td>${H.compass(r.h.wind_direction_10m[i])} ${Math.round(r.h.wind_speed_10m[i])}<span class="muted">/${Math.round(r.h.wind_gusts_10m[i])}</span></td></tr>`).join('');
    const facts = [];
    const windNum = `${Math.round(r.avgWind)} mph from the ${H.compass(r.fromDeg)}, gusts to ${Math.round(r.maxGust)}`;
    if (p.bearing !== null && p.bearing !== undefined) {
      if (g.league.field === 'mlb') {
        const w = mlbWind(p.bearing, r.fromDeg, r.avgWind);
        facts.push(['Wind', `${esc(w.text)}. ${windNum}.${r.avgWind >= 4 ? `<div class="wxa-why">Push toward the outfield (mph, + out / − in): left ${w.parts.lf >= 0 ? '+' : ''}${w.parts.lf} · center ${w.parts.cf >= 0 ? '+' : ''}${w.parts.cf} · right ${w.parts.rf >= 0 ? '+' : ''}${w.parts.rf}</div>` : ''}`]);
        r.out = w.out;
      } else {
        const w = nflWind(p.bearing, r.fromDeg, r.avgWind);
        const kick = r.maxGust >= 30 || w.along >= 15 ? ' Tough for kickers and deep passes.' : r.maxGust >= 20 ? ' Enough to bother long kicks.' : '';
        facts.push(['Wind', `${esc(w.text)}. ${windNum}.${kick}`]);
      }
    } else facts.push(['Wind', `${windNum}.<div class="wxa-why">${p.approx ? 'Forecast for the city; this' : 'This'} field’s direction isn’t on file.</div>`]);
    const rainLine = r.thunder ? 'Thunderstorms possible' : r.rainTotal >= 0.01 ? `${H.inches(r.rainTotal)} expected, ${rainWord(r.maxRate) || 'light rain'} at worst` : r.maxPop >= 20 ? `${r.maxPop}% chance, little expected` : 'None expected';
    facts.push([r.snow > 0 ? 'Snow' : 'Rain', r.snow > 0 ? `${H.inches(r.snow)} of snow during the game` : esc(rainLine)]);
    facts.push(['Temperature', `${Math.round(r.kickT)}° at the start (feels like ${Math.round(r.feels)}°), ${Math.round(r.endT)}° at the end`]);
    facts.push(['Humidity', `${r.hum}%`]);
    const thin = Math.round((1 - r.rho / TYPICAL) * 100);
    facts.push(['Air', `${thin > 0 ? `${thin}% thinner than` : thin < 0 ? `${-thin}% heavier than` : 'About the same as'} a typical 70° sea-level day · elevation ${r.elevFt.toLocaleString()} ft`]);
    if (g.league.field === 'mlb') {
      const ft = Math.round(1.2 * thin + 3 * (r.out || 0));
      facts.push(['Carry', `A 400-ft fly ball goes about ${ft >= 0 ? `${ft} ft farther` : `${-ft} ft shorter`} than normal${Math.abs(ft) >= 15 ? (ft > 0 ? ' — a hitter’s day' : ' — a pitcher’s day') : ''}`]);
    }
    facts.push(['Field', esc(r.field)]);
    facts.push(['Delay risk', `<span class="lvl lvl-${r.risk[0]}"><i aria-hidden="true"></i>${esc(r.risk[1])}</span>`]);
    const ch = changes(r);
    return `<article class="wxs-game">${head}${roofNote}
      <p class="wxs-now">${H.glyph(r.h.weather_code[r.k])} <b>${Math.round(r.kickT)}°</b> ${esc(sky)} at ${g.league.field === 'mlb' ? 'first pitch' : 'kickoff'}</p>
      ${ch ? `<p class="wxs-chg">↻ ${esc(ch)}</p>` : ''}
      <table class="wxd-table cond wxs-facts"><tbody>${facts.map(([a, b]) => `<tr><th scope="row">${a}</th><td>${b}</td></tr>`).join('')}</tbody></table>
      <details class="wxs-hours"><summary>Hour by hour (ET)</summary><table class="wxd-table"><thead><tr><th>Time</th><th>Temp</th><th>Rain</th><th>Wind/gust</th></tr></thead><tbody>${rows}</tbody></table></details>
    </article>`;
  }

  // ======================================================================== golf
  let golfDay = 0;
  function golfFrame(f) {
    const h = f.hourly, d = f.daily;
    const nowIso = new Date().toLocaleString('sv-SE', { timeZone: 'America/New_York' }).replace(' ', 'T').slice(0, 13);
    const now = Math.max(0, h.time.indexOf(`${nowIso}:00`));
    const today = Math.max(0, d.time.indexOf(nowIso.slice(0, 10)));
    const dayHours = (di) => h.time.map((t, i) => (t.startsWith(d.time[di]) ? i : -1)).filter((i) => i >= 0);
    return { h, d, now, today, nowIso, dayHours };
  }
  function wetness(rain48, soil, recentSun) {
    let lvl = rain48 >= 1 ? 3 : rain48 >= 0.5 ? 2 : rain48 >= 0.15 ? 1 : 0;
    if (soil !== null && soil !== undefined) { if (soil >= 0.4) lvl = Math.max(lvl, 2); else if (soil >= 0.33) lvl = Math.max(lvl, 1); else if (soil < 0.2 && lvl > 0) lvl -= 1; }
    if (recentSun && lvl > 0 && rain48 < 0.5) lvl -= 1;
    return [['good', 'Dry and firm'], ['good', 'A little soft'], ['warn', 'Wet: soft fairways, maybe cart-path only'], ['critical', 'Soaked: standing water and cart-path only likely']][lvl];
  }
  function golfCard(c, f) {
    const H = W(), fx = golfFrame(f), { h, d } = fx;
    const di = Math.min(d.time.length - 1, fx.today + golfDay);
    const nowI = fx.now;
    const rain48 = h.precipitation.slice(Math.max(0, nowI - 48), nowI + 1).reduce((s, x) => s + (x || 0), 0);
    const soilNow = h.soil_moisture_0_to_1cm ? h.soil_moisture_0_to_1cm[nowI] : null;
    const sunny = h.cloud_cover.slice(Math.max(0, nowI - 12), nowI + 1).filter((x) => x < 40).length >= 6;
    const wet = wetness(rain48, soilNow, sunny);
    const golf = { ...M().ACTS.find((a) => a.k === 'golf') };
    const best = (len) => M().rate({ ...golf, len }, fx, di, { wetGround: wet[0] !== 'good' }, golfDay === 0 ? nowI : 0);
    const r4 = best(4), r5 = best(5);
    const r = r5 && r4 && r5.score >= r4.score ? r5 : r4;
    const dayHrs = fx.dayHours(di).filter((i) => h.time[i] >= d.sunrise[di].slice(0, 13) && h.time[i] < d.sunset[di] && (golfDay > 0 || i >= nowI));
    const boltHrs = dayHrs.filter((i) => h.weather_code[i] >= 95), maybe = dayHrs.filter((i) => (h.cape[i] || 0) >= 1000 && h.precipitation_probability[i] >= 30);
    const bolt = boltHrs.length ? ['critical', `Thunderstorms likely ${H.clock(h.time[boltHrs[0]])}–${H.clock(h.time[boltHrs[boltHrs.length - 1]])}. Leave the course when you hear thunder.`]
      : maybe.length ? ['warn', `Pop-up storms possible after ${H.clock(h.time[maybe[0]])}`] : ['good', 'Low'];
    const dawn = fx.dayHours(di).find((i) => h.time[i] >= d.sunrise[di].slice(0, 13));
    const frost = dawn !== undefined && h.temperature_2m[dawn] <= 34 && (h.relative_humidity_2m[dawn] || 0) >= 70 ? 'Frost delay likely in the morning' : '';
    const dayRain = dayHrs.reduce((s, i) => s + (h.precipitation[i] || 0), 0);
    const rows = dayHrs.map((i) => `<tr><th scope="row">${H.hourTag(h.time[i])}</th><td>${H.glyph(h.weather_code[i])} ${H.deg(h.temperature_2m[i])}</td>
      <td>${h.precipitation_probability[i] ?? 0}%</td><td>${H.compass(h.wind_direction_10m[i])} ${Math.round(h.wind_speed_10m[i])}<span class="muted">/${Math.round(h.wind_gusts_10m[i])}</span></td></tr>`).join('');
    const facts = [
      ['Best window', r && r.score >= 3 ? `${H.clock(r.start)}–${H.clock(`${r.end.slice(0, 11)}${String(Number(r.end.slice(11, 13)) + 1).padStart(2, '0')}:00`)} · <span class="lvl lvl-${r.score >= 8 ? 'good' : r.score >= 5 ? 'warn' : 'critical'}"><i aria-hidden="true"></i>${r.score}/10</span>${r.why.length ? `<div class="wxa-why">Held back by ${esc(r.why.slice(0, 3).join(', '))}.</div>` : ''}` : r ? 'No good window' : (golfDay === 0 ? 'Too late today' : '—')],
      ['Lightning', `<span class="lvl lvl-${bolt[0]}"><i aria-hidden="true"></i>${esc(bolt[1])}</span>`],
      ['Rain, last 48 h', `${H.inches(rain48)}${dayRain >= 0.01 ? ` · ${H.inches(dayRain)} more expected ${golfDay === 0 ? 'today' : H.dayName(d.time[di])}` : ''}`],
      ['Course', `<span class="lvl lvl-${wet[0]}"><i aria-hidden="true"></i>${esc(wet[1])}</span>${frost ? `<div class="wxa-why">${frost}.</div>` : ''}`],
    ];
    return `<article class="wxs-game"><h3 class="wxs-t">⛳ ${esc(c.name)}</h3>
      <table class="wxd-table cond wxs-facts"><tbody>${facts.map(([a, b]) => `<tr><th scope="row">${a}</th><td>${b}</td></tr>`).join('')}</tbody></table>
      <details class="wxs-hours"><summary>Hour by hour</summary><table class="wxd-table"><thead><tr><th>Time</th><th>Temp</th><th>Rain</th><th>Wind/gust</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="muted">No daylight hours left.</td></tr>'}</tbody></table></details>
      <button type="button" class="linkish" data-wxs-del="${esc(c.name)}">Remove</button>
    </article>`;
  }
  function golfForm() {
    return `<details class="wxd-card wxa-set"${M().cachedPrefs().golf.length ? '' : ' open'}><summary class="sc label">Add a golf course</summary>
      <form data-wxs-find><label>Course name <input name="q" maxlength="80" placeholder="Name and town" autocomplete="off"></label>
        <div class="btn-row"><button class="btn" type="submit">Find</button></div></form>
      <div id="wxs-found"></div><p class="muted">Up to six courses, saved to your Barnaba Daily account.</p></details>`;
  }

  // ======================================================================== the page
  function shell() {
    return `<div id="wxs"><div class="skeleton"><div style="height:120px"></div><div style="height:260px"></div></div></div>`;
  }
  let cache = null;
  async function build(force) {
    if (!force && cache && Date.now() - cache.at < 20 * 60000) return cache;
    const [mine, ...lists] = await Promise.all([watched(), ...LEAGUES.map((lg) => gamesFor(lg).catch(() => null))]);
    const games = lists.map((l, i) => ({ lg: LEAGUES[i], list: l }));
    const all = games.flatMap((x) => x.list || []);
    const places = await Promise.all(all.map((g) => placeOf(g).catch(() => null)));
    const need = all.map((g, i) => ({ g, p: places[i] })).filter((x) => x.p && x.p.roof !== 'dome' && Date.parse(x.g.date) < Date.now() + 15 * 864e5);
    // Several stadiums share the same spot only in name; one request for all of them, split if very many.
    const fc = [];
    for (let i = 0; i < need.length; i += 40) {
      const part = need.slice(i, i + 40);
      const got = await forecasts(part.map((x) => x.p), `hourly=${HOURLY}&past_days=1&forecast_days=16&timezone=GMT`).catch(() => []);
      part.forEach((x, j) => { x.f = got[j]; });
    }
    const reports = new Map();
    all.forEach((g, i) => {
      const p = places[i];
      const n = need.find((x) => x.g === g);
      reports.set(g, p && p.roof === 'dome' ? { g, p } : n && n.f ? gameReport(g, n.f, p) : { g, p, far: !!p });
    });
    const prefs = M().cachedPrefs();
    let golf = [];
    if (prefs.golf.length) {
      golf = await forecasts(prefs.golf, `hourly=${HOURLY},soil_moisture_0_to_1cm&daily=sunrise,sunset&past_days=2&forecast_days=4&timezone=America%2FNew_York`).catch(() => null);
    }
    cache = { at: Date.now(), games, reports, mine, golf, courses: prefs.golf };
    return cache;
  }
  const isMine = (g, mine) => g.teams.some((t) => t && mine.includes(t.toLowerCase()));

  async function fill(force) {
    const el = document.getElementById('wxs');
    if (!el) return;
    let c;
    try { c = await build(force); } catch { el.innerHTML = '<p class="muted">Couldn’t load the games. Pull down to try again.</p>'; return; }
    if (!document.getElementById('wxs')) return;
    const H = W();
    const days = Array.from({ length: 4 }, (_, i) => { const t = new Date(Date.now() + i * 864e5); return i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : H.dayName(t.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })); });
    const golfHtml = `<section class="wxd-card" aria-label="Golf"><h2 class="sc label">Golf</h2>
      ${c.courses.length ? `<div class="seg" role="tablist" aria-label="Day">${days.map((n, i) => `<button type="button" role="tab" data-wxs-day="${i}" aria-selected="${golfDay === i}">${n}</button>`).join('')}</div>
        ${c.golf ? c.courses.map((co, i) => (c.golf[i] ? golfCard(co, c.golf[i]) : '')).join('') : '<p class="muted">Couldn’t reach the forecast.</p>'}` : '<p class="muted">Add the courses you play to see the best tee times, lightning risk and how wet the course is.</p>'}
      ${golfForm()}</section>`;
    const leagues = c.games.map(({ lg, list }) => {
      if (!list) return `<section class="wxd-card"><h2 class="sc label">${lg.name}</h2><p class="muted">Couldn’t load the schedule.</p></section>`;
      const sorted = list.slice().sort((a, b) => (isMine(b, c.mine) - isMine(a, c.mine)) || Date.parse(a.date) - Date.parse(b.date));
      const outdoor = sorted.filter((g) => { const r = c.reports.get(g); return !(r && r.p && r.p.roof === 'dome'); });
      const indoor = sorted.length - outdoor.length;
      const empty = lg.k === 'mlb' ? 'No games in the next few days. Spring training starts in late February.' : lg.k === 'ncaaf' ? 'No games in the next week.' : 'No games in the next week.';
      const shown = outdoor.slice(0, lg.k === 'nfl' ? 16 : 12);
      return `<section class="wxd-card" aria-label="${lg.name}"><h2 class="sc label">${lg.name}</h2>
        ${list.length ? shown.map((g) => gameCard(c.reports.get(g) || { g, far: true }, isMine(g, c.mine))).join('') : `<p class="muted">${empty}</p>`}
        ${outdoor.length > shown.length ? `<p class="muted">${outdoor.length - shown.length} more outdoor games not shown.</p>` : ''}
        ${indoor ? `<p class="muted">${indoor} game${indoor > 1 ? 's' : ''} indoors, where the weather won’t matter.</p>` : ''}</section>`;
    }).join('');
    el.innerHTML = `${golfHtml}${leagues}
      <p class="wxd-src">Games: ESPN · Forecasts: Open-Meteo · Field directions: measured from OpenStreetMap. Wind is the forecast 33 feet up; stadium walls change it on the field.
      Carry: about 1.2 ft per 1% thinner air and 3 ft per mph blowing out, for a 400-ft fly ball.</p>`;
  }

  // ======================================================================== taps
  document.addEventListener('click', async (e) => {
    const d = e.target.closest('[data-wxs-day]');
    if (d) { golfDay = Number(d.dataset.wxsDay) || 0; fill(); return; }
    const add = e.target.closest('[data-wxs-add]');
    if (add) {
      const p = M().cachedPrefs();
      const c = JSON.parse(add.dataset.wxsAdd);
      if (p.golf.length >= 6) { window.BDApp.toast('Six courses at most. Remove one first.'); return; }
      try { await M().savePrefs({ golf: [...p.golf, c] }); window.BDApp.toast('Course added'); cache = null; fill(true); } catch { window.BDApp.toast('Couldn’t save. Try again when online.'); }
      return;
    }
    const del = e.target.closest('[data-wxs-del]');
    if (del) {
      const p = M().cachedPrefs();
      try { await M().savePrefs({ golf: p.golf.filter((c) => c.name !== del.dataset.wxsDel) }); window.BDApp.toast('Removed'); cache = null; fill(true); } catch { window.BDApp.toast('Couldn’t save. Try again when online.'); }
    }
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-wxs-find]');
    if (!f) return;
    e.preventDefault();
    const q = String(new FormData(f).get('q') || '').trim();
    const box = document.getElementById('wxs-found');
    if (!q || !box) return;
    box.innerHTML = '<p class="muted">Looking…</p>';
    try {
      const u = `https://nominatim.openstreetmap.org/search?format=json&limit=6&countrycodes=us&q=${encodeURIComponent(/golf|club|links|country/i.test(q) ? q : `${q} golf`)}`;
      const got = await getJson(u, { headers: { Accept: 'application/json' } });
      if (!got.length) { box.innerHTML = '<p class="muted">Nothing found. Try the full name and the town.</p>'; return; }
      box.innerHTML = `<ul class="wxs-found">${got.map((x) => {
        const name = (x.name || x.display_name.split(',')[0]).slice(0, 60);
        const place = x.display_name.split(',').slice(1, 4).join(',').trim();
        const val = JSON.stringify({ name, lat: Number(x.lat), lon: Number(x.lon) });
        return `<li><b>${esc(name)}</b><br><span class="muted">${esc(place)}</span><br><button type="button" class="btn" data-wxs-add="${esc(val)}">Add</button></li>`;
      }).join('')}</ul>`;
    } catch { box.innerHTML = '<p class="muted">Couldn’t search right now.</p>'; }
  });

  // One game's weather card, for the Game Day page: e is an ESPN event (scoreboard or schedule shape), lgKey nfl/ncaaf/mlb.
  async function oneGame(e, lgKey) {
    const lg = LEAGUES.find((x) => x.k === lgKey);
    if (!lg || !e || !e.competitions) return '';
    const g = toGame(e, lg);
    const p = await placeOf(g).catch(() => null);
    if (!p) return '';
    if (p.roof === 'dome' || Date.parse(g.date) > Date.now() + 15 * 864e5) return gameCard({ g, p, far: p.roof !== 'dome' }, false);
    const f = (await forecasts([p], `hourly=${HOURLY}&past_days=1&forecast_days=16&timezone=GMT`))[0];
    return gameCard(f ? gameReport(g, f, p) : { g, p, far: true }, false);
  }

  window.BDWxSports = { shell, fill, oneGame, _test: { mlbWind, nflWind, density } };
})();

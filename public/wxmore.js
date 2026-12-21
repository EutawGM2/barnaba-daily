// Barnaba Daily: the Weather tab's Activities and Marine pages. Plain JavaScript, no build step.
// Activities works from the forecast the Weather tab already has (Open-Meteo); the weekend planner asks Open-Meteo
// for a few day-trip towns at once. Marine asks NOAA (tides, water temperatures), Open-Meteo Marine (waves) and the
// National Weather Service (Bay and ocean forecasts, advisories) straight from the phone: all free, no keys.
// Personal settings (walk times, school times, which activities to show) are kept in D1, never in this file.
(() => {
  'use strict';

  const W = () => window.BDWeather.H;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const getJson = (u, opts) => fetch(u, opts).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));
  const NWS = { headers: { Accept: 'application/geo+json' } };

  // ======================================================================== your settings
  const DEFAULT_PREFS = {
    walk: { label: 'Morning walk', start: 6, end: 10, minutes: 90, cold: false },
    school: { on: false, leave: '07:45', recess: '11:30', pickup: '15:15' },
    acts: null, // null = all
  };
  let prefs = null;
  function mergePrefs(p) {
    p = p || {};
    return { walk: { ...DEFAULT_PREFS.walk, ...(p.walk || {}) }, school: { ...DEFAULT_PREFS.school, ...(p.school || {}) }, acts: Array.isArray(p.acts) ? p.acts : null, golf: cleanGolf(p.golf), trips: cleanGolf(p.trips, 12), dates: cleanDates(p.dates) };
  }
  // Places picked in the app (never written into this file): golf courses for the Sports page and extra
  // destinations for the Travel page, each [{ name, lat, lon }].
  // Dates to look back on in Weather → Advanced: [{ label, date: 'YYYY-MM-DD' }].
  function cleanDates(a) {
    if (!Array.isArray(a)) return [];
    return a.filter((x) => x && /^\d{4}-\d\d-\d\d$/.test(x.date) && x.date >= '1940-01-01').slice(0, 12).map((x) => ({ label: String(x.label || '').slice(0, 40), date: x.date }));
  }
  function cleanGolf(g, max = 6) {
    if (!Array.isArray(g)) return [];
    return g.filter((c) => c && Number.isFinite(+c.lat) && Number.isFinite(+c.lon))
      .slice(0, max).map((c) => ({ name: String(c.name || 'Course').slice(0, 60), lat: Math.round(c.lat * 1e4) / 1e4, lon: Math.round(c.lon * 1e4) / 1e4 }));
  }
  function cachedPrefs() {
    if (!prefs) { try { prefs = mergePrefs(JSON.parse(localStorage.getItem('bd-wx-prefs'))); } catch { prefs = mergePrefs(null); } }
    return prefs;
  }
  async function loadPrefs() {
    try {
      const r = await getJson('/api/weather/prefs', { cache: 'no-store' });
      prefs = mergePrefs(r.prefs);
      localStorage.setItem('bd-wx-prefs', JSON.stringify(prefs));
    } catch { cachedPrefs(); }
    return prefs;
  }
  // Saves only the parts given; the rest (for example golf courses when the Activities form is saved) is kept.
  async function savePrefs(part) {
    const p = { ...(prefs || cachedPrefs()), ...part };
    const r = await window.BDApp.post('/api/weather/prefs', { prefs: p });
    prefs = mergePrefs(r.prefs || p);
    localStorage.setItem('bd-wx-prefs', JSON.stringify(prefs));
  }

  // ======================================================================== activity ratings
  // Each activity: the hours it can happen, how long it takes, the comfortable feels-like range, the most wind it
  // tolerates, and how much rain spoils it (1 = completely). Ratings are 0-10; official warnings cap them.
  const ACTS = [
    { k: 'walk', icon: '🚶', name: 'Walk', from: 6, to: 10, len: 2, lo: 42, hi: 68, wind: 15, rain: 1, light: true },
    { k: 'golf', icon: '⛳', name: 'Golf', from: 7, to: 18, len: 4, lo: 55, hi: 84, wind: 15, rain: 1, light: true, bolt: true },
    { k: 'hoops', icon: '🏀', name: 'Outdoor basketball', from: 9, to: 20, len: 2, lo: 50, hi: 86, wind: 18, rain: 1, light: true },
    { k: 'lax', icon: '🥍', name: 'Lacrosse practice', from: 15, to: 19, len: 2, lo: 45, hi: 86, wind: 20, rain: 0.7, light: true, bolt: true },
    { k: 'play', icon: '🛝', name: 'Playground', from: 9, to: 18, len: 2, lo: 50, hi: 85, wind: 18, rain: 1, light: true, uv: true },
    { k: 'bike', icon: '🚲', name: 'Bike riding', from: 8, to: 18, len: 2, lo: 55, hi: 82, wind: 12, rain: 1, light: true },
    { k: 'grill', icon: '🍔', name: 'Grilling', from: 16, to: 20, len: 1, lo: 35, hi: 95, wind: 20, rain: 1 },
    { k: 'yard', icon: '🌱', name: 'Yard work', from: 8, to: 17, len: 3, lo: 48, hi: 80, wind: 20, rain: 1, light: true, dry: true },
    { k: 'drive', icon: '🚗', name: 'Driving', from: 6, to: 21, len: 2, lo: -40, hi: 130, wind: 35, rain: 0.25, roads: true },
    { k: 'beach', icon: '🏖️', name: 'Beach or pool', from: 10, to: 17, len: 3, lo: 80, hi: 96, wind: 18, rain: 1, light: true, sun: true },
    { k: 'fire', icon: '🔥', name: 'Backyard fire pit', from: 18, to: 23, len: 2, lo: 35, hi: 72, wind: 10, rain: 1 },
    { k: 'stars', icon: '🔭', name: 'Stargazing', from: 19, to: 23, len: 1, lo: 20, hi: 95, wind: 20, rain: 1, night: true },
  ];

  // One hour for one activity: a score out of 10 and the reasons it lost points.
  function hourScore(a, h, i, ctx) {
    let s = 10;
    const why = [];
    const pop = h.precipitation_probability[i] ?? 0, p = h.precipitation[i] ?? 0, f = h.apparent_temperature[i], t = h.temperature_2m[i];
    const wind = Math.max(h.wind_speed_10m[i] ?? 0, (h.wind_gusts_10m[i] ?? 0) * 0.7);
    const code = h.weather_code[i];
    if (p >= 0.01) { s -= 6 * a.rain; why.push(h.snowfall[i] > 0 ? 'snow' : 'rain'); } else if (pop >= 20) { s -= (pop / 100) * 4 * a.rain; if (pop >= 40) why.push(`${pop}% chance of rain`); }
    if (f < a.lo) { s -= Math.min(7, (a.lo - f) / 4); why.push(`feels like ${Math.round(f)}°`); }
    if (f > a.hi) { s -= Math.min(7, (f - a.hi) / 3); why.push(`feels like ${Math.round(f)}°`); }
    if (wind > a.wind) { s -= Math.min(5, (wind - a.wind) / 4); why.push(`wind ${Math.round(h.wind_speed_10m[i])}, gusts ${Math.round(h.wind_gusts_10m[i])} mph`); }
    if (code >= 95) { s = Math.min(s, a.roads ? 4 : 1); why.push('thunderstorms'); }
    if (a.uv && (h.uv_index[i] ?? 0) >= 8) { s -= 1; why.push('strong sun'); }
    if (a.sun && (h.cloud_cover[i] ?? 0) > 70) { s -= 2; why.push('cloudy'); }
    if (a.dry && ctx.wetGround) { s -= 1.5; why.push('wet ground from recent rain'); }
    if (a.roads) {
      const vis = (h.visibility[i] ?? 20000) / 1609.34;
      if (vis < 0.5) { s -= 4; why.push('dense fog'); } else if (vis < 2) { s -= 1.5; why.push('fog'); }
      if ((h.snowfall[i] ?? 0) > 0) { s -= 5; why.push('snow on the roads'); }
      if (t <= 33 && p > 0) { s -= 5; why.push('possible ice'); }
      if (p >= 0.25) { s -= 2; why.push('heavy rain'); }
    }
    if (a.night) {
      const cc = h.cloud_cover[i] ?? 0;
      s -= cc / 12;
      if (cc > 40) why.push(`${cc}% cloud`);
      if (ctx.moonLit > 50) { s -= ctx.moonLit / 35; why.push(`bright moon (${ctx.moonLit}% lit)`); }
    }
    return { s: Math.max(0, Math.min(10, s)), why };
  }
  // Drops "chance of rain" when rain is certain, and folds several "feels like N°" into one range.
  function tidyWhy(w) {
    if (w.includes('rain') || w.includes('snow')) w = w.filter((x) => !/chance of rain/.test(x));
    const f = w.map((x) => /^feels like (-?\d+)°$/.exec(x)).filter(Boolean).map((x) => Number(x[1]));
    if (f.length < 2) return w;
    const lo = Math.min(...f), hi = Math.max(...f);
    const at = w.findIndex((x) => /^feels like/.test(x));
    const out = w.filter((x) => !/^feels like/.test(x));
    out.splice(at, 0, lo === hi ? `feels like ${lo}°` : `feels like ${lo}–${hi}°`);
    return out;
  }

  // The best stretch on a day: the activity's hours (daylight ones if it needs light), its length, the best average.
  function rate(a, fx, di, ctx, from = 0) {
    const { h, d } = fx;
    const rise = d.sunrise[di], set = d.sunset[di];
    let hrs = fx.dayHours(di).filter((i) => i >= from).filter((i) => { const hr = Number(h.time[i].slice(11, 13)); return hr >= a.from && hr <= a.to; });
    if (a.light) hrs = hrs.filter((i) => h.time[i] >= rise.slice(0, 13) && h.time[i] < set);
    if (a.night) hrs = hrs.filter((i) => h.time[i] >= set);
    if (!hrs.length) return null;
    const scores = hrs.map((i) => hourScore(a, h, i, ctx));
    const len = Math.min(a.len, hrs.length);
    let best = -1, at = 0;
    for (let j = 0; j + len <= hrs.length; j++) {
      if (hrs[j + len - 1] - hrs[j] !== len - 1) continue; // only unbroken hours
      const avg = scores.slice(j, j + len).reduce((x, y) => x + y.s, 0) / len;
      if (avg > best + 0.05) { best = avg; at = j; }
    }
    if (best < 0) return null;
    const why = tidyWhy([...new Set(scores.slice(at, at + len).flatMap((x) => x.why))]);
    return { score: Math.round(best), start: h.time[hrs[at]], end: h.time[hrs[at + len - 1]], why, len };
  }

  const dot = (s) => (s >= 8 ? 'good' : s >= 5 ? 'warn' : 'critical');
  const until = (iso) => { const hh = Number(iso.slice(11, 13)) + 1; return `${iso.slice(0, 11)}${String(Math.min(hh, 23)).padStart(2, '0')}:${hh >= 24 ? '59' : '00'}`; };
  const window_ = (r) => `${W().clock(r.start)}–${W().clock(until(r.end))}`;

  function liveWarnings() {
    try {
      const live = JSON.parse(localStorage.getItem('bd-live'));
      return ((live && live.weather && live.weather.alerts) || []).filter((a) => /Warning/.test(a.event || ''));
    } catch { return []; }
  }

  let actDay = 'today';
  function activitiesTable(data, p) {
    const H = W(), fx = H.frame(data.fc), { d, today, now } = fx;
    const tomorrow = actDay === 'tomorrow' || Number(fx.nowIso.slice(11, 13)) >= 21;
    const di = tomorrow ? today + 1 : today;
    const rain12 = fx.h.precipitation.slice(Math.max(0, now - 12), now + 1).reduce((x, y) => x + (y || 0), 0);
    const mn = H.moon(d.time[di], data.fc.utc_offset_seconds || 0, data.fc.latitude, data.fc.longitude);
    const ctx = { wetGround: rain12 >= 0.15, moonLit: mn.lit };
    const warn = liveWarnings();
    const wanted = p.acts ? ACTS.filter((a) => p.acts.includes(a.k)) : ACTS;
    const rows = wanted.map((a0) => {
      const a = a0.k === 'walk' ? { ...a0, name: p.walk.label || a0.name, from: p.walk.start, to: Math.max(p.walk.start, p.walk.end - 1), len: Math.max(1, Math.round(p.walk.minutes / 60)) } : a0;
      const r = rate(a, fx, di, ctx, tomorrow ? 0 : now);
      if (!r) return `<tr><th scope="row">${a.icon} ${esc(a.name)}</th><td class="muted">—</td><td class="muted">${tomorrow ? 'Not tomorrow' : 'Too late today'}</td></tr>`;
      let score = r.score, why = r.why;
      if (warn.length && !a.roads) { score = Math.min(score, 3); why = [`${warn[0].event} in effect`, ...why]; }
      const reason = why.length ? `Held back by ${why.slice(0, 3).join(', ')}.` : 'Nothing holding it back.';
      return `<tr><th scope="row">${a.icon} ${esc(a.name)}</th>
        <td><span class="lvl lvl-${dot(score)}"><i aria-hidden="true"></i>${score}/10</span></td>
        <td>${score >= 4 ? esc(window_(r)) : '—'}<div class="wxa-why">${esc(reason)}</div></td></tr>`;
    }).join('');
    return `<section class="wxd-card" aria-label="Activity forecast">
      <h2 class="sc label">Activities</h2>
      <div class="seg" role="tablist" aria-label="Day">
        <button type="button" role="tab" data-wxa-day="today" aria-selected="${!tomorrow}">Today</button>
        <button type="button" role="tab" data-wxa-day="tomorrow" aria-selected="${tomorrow}">Tomorrow</button></div>
      ${warn.length ? `<p class="wx-alert">⚠︎ ${esc(warn[0].event)}: official warnings come first, so outdoor ratings are capped.</p>` : ''}
      <table class="wxd-table wxa"><thead><tr><th scope="col">Activity</th><th scope="col">Rating</th><th scope="col">Best time</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="wxd-note">Ratings weigh rain, feels-like temperature, wind and storms for each activity's usual hours${ctx.wetGround ? '; the ground is still wet from recent rain' : ''}. Choose which activities show in “Your settings” below.</p>
    </section>`;
  }

  // ======================================================================== the morning walk
  function clothes(f, cold) {
    let c = f < 20 ? 'Heavy layers: base layer, insulated jacket, hat, insulated gloves, neck gaiter'
      : f < 32 ? 'Warm jacket over a base layer, hat and insulated gloves'
        : f < 42 ? 'Light jacket or fleece, gloves and a hat'
          : f < 52 ? 'Long sleeves and a light layer; thin gloves early'
            : f < 64 ? 'Long-sleeve shirt or a light layer'
              : f < 75 ? 'T-shirt and shorts' : 'Lightest clothes you have; bring water';
    if (f >= 45) c += '. A weighted vest adds warmth: dress a layer lighter than usual';
    if (cold && f < 55) c += f < 40 ? '. For cold-sensitive hands: mittens over liners and hand warmers, and warm your hands before you head out'
      : '. For cold-sensitive hands: gloves or liners even if the rest of you feels fine';
    return `${c}.`;
  }
  // The walk card's pollen line: the Allergy & Air estimate (see wxair.js) for the walk's day.
  function pollenNote(data, di) {
    const A = window.BDWxAir;
    if (!A) return '';
    const pp = A.today(data, di);
    return pp.top ? `Pollen: ${pp.word.toLowerCase()}, mostly ${A.WHO[pp.top]} (estimate).` : 'Pollen: none in the air (estimate).';
  }
  function walkCard(data, p) {
    const H = W(), fx = H.frame(data.fc), { h, d, today, now } = fx;
    const nowHr = Number(fx.nowIso.slice(11, 13));
    const di = nowHr < p.walk.end ? today : today + 1;
    const from = nowHr < p.walk.end ? now : 0;
    const hrs = fx.dayHours(di).filter((i) => i >= from).filter((i) => { const hr = Number(h.time[i].slice(11, 13)); return hr >= p.walk.start && hr <= p.walk.end; });
    if (!hrs.length) return '';
    const a = { ...ACTS[0], lo: 42, hi: 68 };
    const rows = hrs.map((i) => {
      const s = Math.round(hourScore(a, h, i, {}).s);
      return `<tr><th scope="row">${esc(H.clock(h.time[i]))}</th><td>${H.deg(h.temperature_2m[i])}</td><td>${H.deg(h.apparent_temperature[i])}</td>
        <td>${esc(h.precipitation_probability[i] ?? 0)}%</td><td>${esc(Math.round(h.wind_speed_10m[i]))} mph</td>
        <td><span class="lvl lvl-${dot(s)}"><i aria-hidden="true"></i>${s}/10</span></td></tr>`;
    }).join('');
    const lit = (i) => hourScore(a, h, i, {}).s - (h.time[i] < d.sunrise[di].slice(0, 13) ? 2 : 0); // light matters on a walk
    const best = hrs.reduce((b, i) => (lit(i) > lit(b) ? i : b), hrs[0]);
    const notes = [];
    const rise = d.sunrise[di];
    if (h.time[hrs[0]] < rise) notes.push(`It's dark until sunrise at ${H.clock(rise)}: wear something reflective or a light.`);
    const before = h.precipitation.slice(Math.max(0, hrs[0] - 8), hrs[0]).reduce((x, y) => x + (y || 0), 0);
    const coldest = Math.min(...hrs.map((i) => h.temperature_2m[i]));
    if (before >= 0.02 && coldest <= 33) notes.push('Rain overnight with temperatures near freezing: watch for icy patches, especially on bridges and shaded paths.');
    else if (before >= 0.02) notes.push('Pavement will be wet from overnight rain.');
    const chill = hrs.find((i) => h.temperature_2m[i] - h.apparent_temperature[i] >= 5);
    if (chill !== undefined) notes.push(`Wind chill: it will feel about ${Math.round(h.temperature_2m[chill] - h.apparent_temperature[chill])}° colder than the thermometer says.`);
    const muggy = hrs.find((i) => h.apparent_temperature[i] - h.temperature_2m[i] >= 4 && h.temperature_2m[i] >= 75);
    if (muggy !== undefined) notes.push('Humid enough to feel hotter than it is: start early and bring water.');
    const aq = data.aq && data.aq.hourly;
    if (aq && aq.time) {
      const at = aq.time.indexOf(h.time[best]);
      const v = at >= 0 ? aq.us_aqi[at] : null;
      if (typeof v === 'number') notes.push(`Air quality around ${H.clock(h.time[best])}: ${v} (${H.aqiWord(v).toLowerCase()}).`);
    }
    notes.push(`What to wear at ${H.clock(h.time[best])}: ${clothes(h.apparent_temperature[best], p.walk.cold)}`);
    return `<section class="wxd-card" aria-label="${esc(p.walk.label)} forecast">
      <h2 class="sc label">${esc(p.walk.label)} · ${di === today ? 'Today' : 'Tomorrow'}</h2>
      <p class="wxd-lede">Best start: <b>${esc(H.clock(h.time[best]))}</b>${/\.$/.test(H.clock(h.time[best])) ? "" : "."} ${esc(pollenNote(data, di))}</p>
      <table class="wxd-table wxw"><thead><tr><th scope="col">Time</th><th scope="col">Temp</th><th scope="col">Feels</th><th scope="col">Rain</th><th scope="col">Wind</th><th scope="col">Rating</th></tr></thead><tbody>${rows}</tbody></table>
      <ul class="wxa-notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
    </section>`;
  }

  // ======================================================================== school day
  function hourIndex(fx, di, hhmm) {
    if (!/^\d{2}:\d{2}$/.test(hhmm || '')) return -1;
    return fx.h.time.indexOf(`${fx.d.time[di]}T${hhmm.slice(0, 2)}:00`);
  }
  function schoolCard(data, p) {
    if (!p.school.on) {
      return `<section class="wxd-card" aria-label="School day"><h2 class="sc label">School Day</h2>
        <p class="muted">Add the school's drop-off, recess and pickup times in “Your settings” below to see a school-day forecast with jacket and umbrella calls.</p></section>`;
    }
    const H = W(), fx = H.frame(data.fc), { h, d, today } = fx;
    const nowHm = fx.nowIso.slice(11, 16);
    let di = today;
    const weekday = (k) => new Date(`${d.time[k]}T12:00:00`).getDay();
    if (nowHm > (p.school.pickup || '15:00')) di++;
    while (di < d.time.length && [0, 6].includes(weekday(di))) di++;
    if (di >= d.time.length) return '';
    const at = [['Drop-off', p.school.leave], ['Recess', p.school.recess], ['Pickup', p.school.pickup]].filter(([, t]) => t).map(([n, t]) => [n, hourIndex(fx, di, t)]).filter(([, i]) => i >= 0);
    if (!at.length) return '';
    const times = { 'Drop-off': p.school.leave, Recess: p.school.recess, Pickup: p.school.pickup };
    const rows = at.map(([n, i]) => `<tr><th scope="row">${esc(n)} (${esc(H.clock(`2000-01-01T${times[n]}`))})</th><td>${H.deg(h.temperature_2m[i])} <span class="muted">feels</span> ${H.deg(h.apparent_temperature[i])}</td>
      <td>${esc(h.precipitation_probability[i] ?? 0)}% rain</td><td>${esc(H.describe(h.weather_code[i]))}</td></tr>`).join('');
    const feels = at.map(([, i]) => h.apparent_temperature[i]);
    const coldest = Math.min(...feels);
    const wetAt = at.filter(([, i]) => (h.precipitation_probability[i] ?? 0) >= 40 || (h.precipitation[i] ?? 0) >= 0.02);
    const calls = [];
    calls.push(coldest < 35 ? '🧥 Winter coat' : coldest < 50 ? '🧥 Jacket' : coldest < 62 ? '👕 Light layer or sweatshirt' : '👕 No jacket needed');
    if (coldest < 35) calls.push('🧤 Gloves and a hat');
    else if (coldest < 42) calls.push('🧢 A hat or gloves for recess');
    if (wetAt.length) calls.push(`☂ Umbrella or rain jacket${wetAt.length < at.length ? ` (${wetAt.map(([n]) => n.toLowerCase()).join(' and ')})` : ''}`);
    const snowy = at.some(([, i]) => (h.snowfall[i] ?? 0) > 0);
    if (snowy) calls.push('🥾 Boots: snow is possible');
    const after = rate({ ...ACTS[4], from: 15, to: 18, len: 2 }, fx, di, { wetGround: false, moonLit: 0 });
    const dayLabel = di === today ? 'Today' : di === today + 1 ? 'Tomorrow' : new Date(`${d.time[di]}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long' });
    return `<section class="wxd-card" aria-label="School day">
      <h2 class="sc label">School Day · ${esc(dayLabel)}</h2>
      <table class="wxd-table cond"><tbody>${rows}</tbody></table>
      <p class="wxa-calls">${calls.map((c) => `<span>${esc(c)}</span>`).join('')}</p>
      ${after ? `<p class="wxd-note">After school outside: <span class="lvl lvl-${dot(after.score)}"><i aria-hidden="true"></i>${after.score}/10</span>${after.score >= 4 ? `, best ${esc(window_(after))}` : ''}
        · Delays and closures show on the Local tab.</p>` : ''}
    </section>`;
  }

  // ======================================================================== weekend planner
  const TRIPS = [
    ['Annapolis', 38.978, -76.492], ['Baltimore', 39.29, -76.612], ['Washington, DC', 38.9, -77.037], ['Frederick', 39.414, -77.411],
    ['St. Michaels', 38.785, -76.224], ['Philadelphia', 39.952, -75.165], ['Rehoboth Beach', 38.72, -75.076], ['Ocean City', 38.336, -75.085],
    ['Gettysburg', 39.831, -77.231], ['Hershey', 40.286, -76.65], ['Harpers Ferry', 39.325, -77.744], ['Lancaster', 40.038, -76.306],
  ];
  let tripMem = null;
  async function tripData() {
    if (!tripMem) { try { tripMem = JSON.parse(localStorage.getItem('bd-wx-trips')); } catch { tripMem = null; } }
    if (tripMem && Date.now() - tripMem.at < 3 * 3600 * 1000) return tripMem;
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${TRIPS.map((t) => t[1]).join(',')}&longitude=${TRIPS.map((t) => t[2]).join(',')}`
      + '&daily=weather_code,temperature_2m_max,precipitation_probability_max,precipitation_sum,wind_gusts_10m_max&forecast_days=9'
      + '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FNew_York';
    const rows = await getJson(u);
    tripMem = { at: Date.now(), rows: Array.isArray(rows) ? rows : [rows] };
    try { localStorage.setItem('bd-wx-trips', JSON.stringify(tripMem)); } catch { /* full */ }
    return tripMem;
  }
  function dayRating(d, i) {
    let s = 10;
    const pop = d.precipitation_probability_max[i] ?? 0, p = d.precipitation_sum[i] ?? 0, t = d.temperature_2m_max[i], g = d.wind_gusts_10m_max[i] ?? 0;
    s -= (pop / 100) * 4;
    if (p >= 0.1) s -= Math.min(4, p * 8);
    if (t < 60) s -= Math.min(6, (60 - t) / 4); else if (t > 88) s -= Math.min(5, (t - 88) / 2);
    if (g > 30) s -= (g - 30) / 5;
    if (d.weather_code[i] >= 95) s -= 2;
    return Math.max(0, s);
  }
  const verdict = (s) => (s >= 7.5 ? ['good', 'Excellent'] : s >= 5.5 ? ['good', 'Good'] : s >= 3.5 ? ['warn', 'Fair'] : ['critical', 'Poor']);
  function weekendShell() {
    return `<section class="wxd-card" aria-label="Weekend planner"><h2 class="sc label">Weekend Planner</h2>
      <div id="wxa-weekend"><p class="muted">Checking day-trip towns…</p></div></section>`;
  }
  async function fillWeekend() {
    const el = document.getElementById('wxa-weekend');
    if (!el) return;
    try {
      const { rows } = await tripData();
      const days = rows[0].daily.time;
      const dow = (s) => new Date(`${s}T12:00:00`).getDay();
      let sat = days.findIndex((s) => dow(s) === 6);
      const sun = days.findIndex((s, i) => dow(s) === 0 && (sat < 0 || i > sat));
      if (dow(days[0]) === 0) sat = -1; // it's Sunday: just today
      const cols = [[sat, 'Saturday'], [dow(days[0]) === 0 ? 0 : sun, 'Sunday']].filter(([i]) => i >= 0);
      const list = TRIPS.map((t, k) => ({ name: t[0], d: rows[k] && rows[k].daily, s: cols.map(([i]) => (rows[k] ? dayRating(rows[k].daily, i) : null)) }))
        .filter((x) => x.d).sort((a, b) => Math.max(...b.s) - Math.max(...a.s));
      const cell = (x, ci) => {
        const i = cols[ci][0], [lv, word] = verdict(x.s[ci]);
        return `<td><span class="lvl lvl-${lv}"><i aria-hidden="true"></i>${word}</span><div class="wxa-why">${Math.round(x.d.temperature_2m_max[i])}°, ${x.d.precipitation_probability_max[i] ?? 0}% rain</div></td>`;
      };
      el.innerHTML = `<p class="wxd-lede">Where the weather is best for a family outing within about three hours.</p>
        <table class="wxd-table wxa"><thead><tr><th scope="col">Destination</th>${cols.map(([i, n]) => `<th scope="col">${n} ${esc(W().monthDay(days[i]))}</th>`).join('')}</tr></thead>
        <tbody>${list.map((x) => `<tr><th scope="row">${esc(x.name)}</th>${cols.map((c, ci) => cell(x, ci)).join('')}</tr>`).join('')}</tbody></table>`;
    } catch {
      el.innerHTML = '<p class="muted">Couldn’t reach the forecast for day-trip towns. Pull down to try again.</p>';
    }
  }

  // ======================================================================== home and yard
  function yardCard(data) {
    const H = W(), fx = H.frame(data.fc), { h, d, today, now } = fx;
    const month = Number(fx.nowIso.slice(5, 7));
    const growing = month >= 3 && month <= 11;
    const days = []; for (let i = today; i < Math.min(d.time.length, today + 7); i++) days.push(i);
    const dn = (i) => (i === today ? 'today' : i === today + 1 ? 'tomorrow' : new Date(`${d.time[i]}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long' }));
    const rows = [];
    const add = (k, v) => rows.push(`<tr><th scope="row">${k}</th><td>${v}</td></tr>`);

    // Mowing: a dry day after a dry day, mild, not much chance of rain.
    if (growing) {
      const mow = days.map((i) => {
        let s = 10 - (d.precipitation_probability_max[i] ?? 0) / 15 - (d.precipitation_sum[i] ?? 0) * 20 - (d.precipitation_sum[i - 1] ?? 0) * 12;
        const t = d.temperature_2m_max[i];
        if (t < 50) s -= (50 - t) / 3; if (t > 88) s -= (t - 88) / 2;
        return { i, s };
      }).sort((a, b) => b.s - a.s)[0];
      add('Best day to mow', mow.s >= 5 ? `<b>${esc(dn(mow.i))}</b> (${Math.round(d.temperature_2m_max[mow.i])}°, dry grass)` : 'No good dry day this week');
    } else add('Mowing', 'The lawn is dormant; no mowing needed.');

    // Watering: about an inch a week in the growing season, counting yesterday's rain and the next three days.
    const next3 = days.slice(0, 3).reduce((s, i) => s + (d.precipitation_sum[i] || 0), 0);
    const past = d.precipitation_sum[today - 1] || 0;
    if (!growing) add('Watering', 'Not needed this time of year.');
    else if (next3 >= 0.5) add('Watering', `Skip it: ${esc(H.inches(next3))} of rain expected over the next three days.`);
    else if (past + next3 >= 0.3) add('Watering', 'Probably not needed; rain is keeping up.');
    else add('Watering', `Water this week: only ${esc(H.inches(past + next3))} of rain yesterday and the next three days.`);

    // Frost and freeze.
    const frost = []; for (let i = today; i < Math.min(d.time.length, today + 10); i++) if (d.temperature_2m_min[i] <= 34) frost.push(i);
    add('Frost', frost.length ? `${d.temperature_2m_min[frost[0]] <= 28 ? '<b>Hard freeze</b>' : 'Frost possible'} ${esc(dn(frost[0]))} night (low ${Math.round(d.temperature_2m_min[frost[0]])}°)${frost.length > 1 ? `, ${frost.length} frosty nights in the next 10 days` : ''}.`
      : 'No frost in the next 10 days.');

    // Soil temperature and what it's good for.
    const soil = h.soil_temperature_6cm ? h.soil_temperature_6cm[now] : null;
    if (typeof soil === 'number') {
      const use = soil < 40 ? 'too cold for seed or planting' : soil < 50 ? 'too cold for grass seed; fine for planting trees and shrubs'
        : soil < 65 ? 'right for cool-season grass seed (fescue, bluegrass) and cool crops' : soil < 70 ? 'good for warm-season grass and most planting'
          : 'warm: good for warm-season grass; too warm for new cool-season seed';
      add('Soil temperature', `${Math.round(soil)}° at 2 inches: ${esc(use)}.`);
    }

    // Painting and deck staining: 50-90°, dry that day and the next, not too humid.
    const paint = days.find((i) => {
      const hrs = fx.dayHours(i).filter((j) => { const hr = Number(h.time[j].slice(11, 13)); return hr >= 10 && hr <= 16; });
      const rh = hrs.reduce((s, j) => s + (h.relative_humidity_2m[j] || 0), 0) / (hrs.length || 1);
      return d.temperature_2m_max[i] >= 55 && d.temperature_2m_max[i] <= 90 && d.temperature_2m_min[i] >= 45 && (d.precipitation_sum[i] || 0) < 0.01
        && (d.precipitation_sum[i + 1] || 0) < 0.02 && (d.precipitation_probability_max[i] ?? 0) < 30 && rh < 75;
    });
    add('Painting or deck staining', paint !== undefined ? `<b>${esc(dn(paint))}</b> works: mild, dry and dry the day after.` : 'No good window this week (needs 50–90°, low humidity and two dry days).');

    // Gutters.
    const heavy = days.find((i) => (d.precipitation_sum[i] || 0) >= 1);
    if (heavy !== undefined) add('Gutters', `Heavy rain ${esc(dn(heavy))} (${esc(H.inches(d.precipitation_sum[heavy]))}): clear the gutters before then.`);
    else if ([4, 11, 12].includes(month)) add('Gutters', month === 4 ? 'Spring: clear out seed pods and blossoms.' : 'Leaf season: check the gutters after the last leaves drop.');

    // Frozen pipes.
    const deep = days.find((i) => d.temperature_2m_min[i] <= 20);
    if (deep !== undefined) add('Frozen pipes', `<b>Risk ${esc(dn(deep))} night</b> (low ${Math.round(d.temperature_2m_min[deep])}°): disconnect hoses, open cabinet doors on outside walls${d.temperature_2m_min[deep] <= 10 ? ', and let faucets drip' : ''}.`);

    // Wind: outdoor furniture and the trampoline.
    const gust = days.slice(0, 4).find((i) => (d.wind_gusts_10m_max[i] || 0) >= 35);
    add('Wind', gust !== undefined ? `<b>Gusts to ${Math.round(d.wind_gusts_10m_max[gust])} mph ${esc(dn(gust))}</b>: secure the trampoline, umbrellas and outdoor furniture.` : 'No damaging gusts in the next four days.');

    // Mosquitoes and ticks.
    const lows = days.slice(0, 5).map((i) => d.temperature_2m_min[i]), highs = days.slice(0, 5).map((i) => d.temperature_2m_max[i]);
    const avgLow = lows.reduce((s, x) => s + x, 0) / lows.length, avgHigh = highs.reduce((s, x) => s + x, 0) / highs.length;
    const mosq = avgLow >= 62 ? 'high' : avgLow >= 52 ? 'moderate' : avgHigh >= 60 ? 'low' : 'none';
    const tick = avgHigh >= 70 ? 'high' : avgHigh >= 50 ? 'moderate' : avgHigh >= 40 ? 'low (ticks stay active above freezing)' : 'very low';
    add('Mosquitoes and ticks', `Mosquitoes: ${mosq}. Ticks: ${tick}.`);

    return `<section class="wxd-card" aria-label="Home and yard"><h2 class="sc label">Home &amp; Yard</h2>
      <table class="wxd-table cond yard"><tbody>${rows.join('')}</tbody></table></section>`;
  }

  // ======================================================================== settings form
  function settingsForm(p) {
    const hours = (sel) => Array.from({ length: 24 }, (_, i) => `<option value="${i}"${i === sel ? ' selected' : ''}>${W().clock(`2000-01-01T${String(i).padStart(2, '0')}:00`)}</option>`).join('');
    const on = p.acts || ACTS.map((a) => a.k);
    return `<details class="wxd-card wxa-set"><summary class="sc label">Your settings</summary>
      <form data-wxa-prefs>
        <fieldset><legend>Walk</legend>
          <label>Name it <input name="label" maxlength="40" value="${esc(p.walk.label)}"></label>
          <label>From <select name="start">${hours(p.walk.start)}</select></label>
          <label>to <select name="end">${hours(p.walk.end)}</select></label>
          <label>Takes about <input name="minutes" type="number" inputmode="numeric" min="15" max="300" value="${esc(p.walk.minutes)}"> minutes</label>
          <label class="chk"><input type="checkbox" name="cold"${p.walk.cold ? ' checked' : ''}> Cold-sensitive hands (extra cold-weather advice)</label>
        </fieldset>
        <fieldset><legend>School day</legend>
          <label class="chk"><input type="checkbox" name="school"${p.school.on ? ' checked' : ''}> Show the school-day forecast</label>
          <label>Drop-off <input type="time" name="leave" value="${esc(p.school.leave)}"></label>
          <label>Recess <input type="time" name="recess" value="${esc(p.school.recess)}"></label>
          <label>Pickup <input type="time" name="pickup" value="${esc(p.school.pickup)}"></label>
        </fieldset>
        <fieldset><legend>Activities to show</legend>
          ${ACTS.map((a) => `<label class="chk"><input type="checkbox" name="act" value="${a.k}"${on.includes(a.k) ? ' checked' : ''}> ${a.icon} ${esc(a.name)}</label>`).join('')}
        </fieldset>
        <p class="muted">Saved to your Barnaba Daily account, not to the phone.</p>
        <div class="btn-row"><button class="btn" type="submit">Save</button></div>
      </form></details>`;
  }

  function activities(data) {
    const p = cachedPrefs();
    return `${activitiesTable(data, p)}${walkCard(data, p)}${schoolCard(data, p)}${weekendShell()}${yardCard(data)}${settingsForm(p)}`;
  }

  // ======================================================================== Marine
  const SPOTS = [
    { k: 'severn', name: 'Severn River & Annapolis', tide: '8575512', temp: '8575512', lat: 38.983, lon: -76.48, zone: 'ANZ532' },
    { k: 'magothy', name: 'Magothy River', tide: '8575229', tideName: 'Mountain Point', temp: '8575512', lat: 39.062, lon: -76.433, zone: 'ANZ531' },
    { k: 'sandy', name: 'Sandy Point', tide: '8575512', tideName: 'Annapolis', temp: '8575512', lat: 39.012, lon: -76.395, zone: 'ANZ531', waves: true },
    { k: 'kent', name: 'Kent Island', tide: '8572770', tideName: 'Matapeake', temp: '8573364', lat: 38.957, lon: -76.355, zone: 'ANZ532', waves: true },
    { k: 'bay', name: 'Chesapeake Bay (Thomas Point)', tide: '8575737', tideName: 'Thomas Point Shoal', temp: '8575512', lat: 38.9, lon: -76.43, zone: 'ANZ532', waves: true },
    { k: 'oc', name: 'Ocean City', tide: '8570283', temp: '8570283', lat: 38.336, lon: -75.08, zone: 'ANZ650', waves: true, wavesAt: [38.33, -75.05] },
    { k: 'de', name: 'Delaware beaches (Rehoboth)', tide: '8557863', tideName: 'Rehoboth Beach', temp: '8557380', lat: 38.72, lon: -75.076, zone: 'ANZ455', waves: true, wavesAt: [38.72, -75.06] },
  ];
  const ZONES = { ANZ531: 'Bay: Pooles Island to Sandy Point', ANZ532: 'Bay: Sandy Point to North Beach', ANZ650: 'Ocean: Fenwick Island to Chincoteague', ANZ455: 'Ocean: Cape Henlopen to Fenwick Island' };
  const BRIDGE = [38.993, -76.381];
  const ymd = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
  const coops = (station, product, extra) => `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?station=${station}&product=${product}${extra}`
    + '&units=english&time_zone=lst_ldt&format=json&application=barnaba_daily';
  const kt = (mph) => Math.round(mph * 0.869);

  let marineMem = null;
  async function marineData(force) {
    if (!force && marineMem && Date.now() - marineMem.at < 15 * 60 * 1000) return marineMem;
    const tides = [...new Set(SPOTS.map((s) => s.tide))], temps = [...new Set(SPOTS.map((s) => s.temp))];
    const wavePts = SPOTS.filter((s) => s.waves).map((s) => s.wavesAt || [s.lat, s.lon]);
    const pts = [...SPOTS.map((s) => [s.lat, s.lon]), BRIDGE];
    const zones = [...new Set(SPOTS.map((s) => s.zone))];
    const jobs = {
      tides: Promise.allSettled(tides.map((t) => getJson(coops(t, 'predictions', `&datum=MLLW&interval=hilo&begin_date=${ymd()}&range=48`)))),
      temps: Promise.allSettled(temps.map((t) => getJson(coops(t, 'water_temperature', '&date=latest')))),
      waves: getJson(`https://marine-api.open-meteo.com/v1/marine?latitude=${wavePts.map((p) => p[0]).join(',')}&longitude=${wavePts.map((p) => p[1]).join(',')}`
        + '&hourly=wave_height,wave_period&length_unit=imperial&forecast_days=2&timezone=America%2FNew_York'),
      wind: getJson(`https://api.open-meteo.com/v1/forecast?latitude=${pts.map((p) => p[0]).join(',')}&longitude=${pts.map((p) => p[1]).join(',')}`
        + '&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m&hourly=wind_speed_10m,wind_gusts_10m&forecast_days=2&wind_speed_unit=mph&timezone=America%2FNew_York'),
      zfc: Promise.allSettled(zones.map((z) => getJson(`https://api.weather.gov/zones/marine/${z}/forecast`, NWS))),
      alerts: Promise.allSettled([
        getJson(`https://api.weather.gov/alerts/active?zone=${zones.join(',')}`, NWS),
        ...[[38.98, -76.49], [38.34, -75.085], [38.72, -75.08]].map(([la, lo]) => getJson(`https://api.weather.gov/alerts/active?point=${la},${lo}`, NWS)),
      ]),
    };
    const out = { at: Date.now() };
    const [tR, wtR, wvR, wnR, zR, aR] = await Promise.allSettled(Object.values(jobs));
    out.tides = {}; if (tR.status === 'fulfilled') tR.value.forEach((r, i) => { if (r.status === 'fulfilled' && r.value.predictions) out.tides[tides[i]] = r.value.predictions; });
    out.temps = {}; if (wtR.status === 'fulfilled') wtR.value.forEach((r, i) => { const v = r.status === 'fulfilled' && r.value.data && Number(r.value.data[0].v); if (Number.isFinite(v)) out.temps[temps[i]] = { v, t: r.value.data[0].t }; });
    out.waves = wvR.status === 'fulfilled' ? (Array.isArray(wvR.value) ? wvR.value : [wvR.value]) : [];
    out.wind = wnR.status === 'fulfilled' ? (Array.isArray(wnR.value) ? wnR.value : [wnR.value]) : [];
    out.zfc = {}; if (zR.status === 'fulfilled') zR.value.forEach((r, i) => { if (r.status === 'fulfilled') out.zfc[zones[i]] = r.value.properties; });
    const seen = new Set(); out.alerts = [];
    if (aR.status === 'fulfilled') {
      for (const r of aR.value) {
        if (r.status !== 'fulfilled') continue;
        for (const f of r.value.features || []) {
          const p = f.properties || {};
          const key = `${p.event}|${p.headline}`;
          if (seen.has(key) || p.status !== 'Actual') continue;
          seen.add(key);
          out.alerts.push(p);
        }
      }
    }
    marineMem = out;
    return out;
  }

  const tideTime = (t) => W().clock(t.replace(' ', 'T'));
  const tideDay = (t) => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    return t.slice(0, 10) === today ? '' : ' tmrw';
  };
  function nextTides(list) {
    const nowStr = new Date().toLocaleString('sv-SE', { timeZone: 'America/New_York' }).slice(0, 16);
    return (list || []).filter((p) => p.t >= nowStr).slice(0, 4);
  }

  function marineShell() {
    return '<div id="wx-marine"><div class="skeleton"><div style="height:120px"></div><div style="height:300px"></div></div></div>';
  }
  async function fillMarine(force) {
    const el = document.getElementById('wx-marine');
    if (!el) return;
    let m;
    try { m = await marineData(force); } catch { el.innerHTML = '<p class="muted">Couldn’t reach the marine forecasts. Pull down to try again.</p>'; return; }
    if (!document.getElementById('wx-marine')) return;
    const H = W();
    let wi = 0;
    const waveFor = {};
    SPOTS.forEach((s) => { if (s.waves) waveFor[s.k] = m.waves[wi++]; });
    const nowIdx = (series) => {
      if (!series || !series.hourly || !Array.isArray(series.hourly.time)) return -1;
      const nowH = new Date().toLocaleString('sv-SE', { timeZone: 'America/New_York' }).slice(0, 13).replace(' ', 'T');
      return series.hourly.time.findIndex((t) => t.startsWith(nowH));
    };

    // Advisories first.
    const adv = m.alerts.length ? `<section class="wxd-card" aria-label="Marine advisories"><h2 class="sc label">Advisories</h2>
      ${m.alerts.map((a) => `<div class="wx-alert">⚠︎ ${esc(a.event)}${a.ends || a.expires ? ` until ${esc(new Date(a.ends || a.expires).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }))}` : ''}
        ${a.areaDesc ? `<div class="wx-alert-h">${esc(a.areaDesc.slice(0, 160))}</div>` : ''}</div>`).join('')}</section>`
      : '<section class="wxd-card" aria-label="Marine advisories"><h2 class="sc label">Advisories</h2><p>No small craft, gale, coastal flood or surge advisories right now.</p></section>';

    // The Bay Bridge.
    const bw = m.wind[SPOTS.length];
    let bridge = '';
    if (bw && bw.hourly && bw.current && Array.isArray(bw.hourly.wind_gusts_10m)) {
      const i0 = Math.max(0, nowIdx(bw));
      const next = bw.hourly.wind_gusts_10m.slice(i0, i0 + 24);
      const peak = Math.max(...next);
      const maxG = Math.max(peak, bw.current.wind_gusts_10m || 0), maxW = Math.max(bw.current.wind_speed_10m || 0, ...bw.hourly.wind_speed_10m.slice(i0, i0 + 24));
      const at = bw.hourly.time[i0 + next.indexOf(peak)];
      const level = maxG >= 50 || maxW >= 40 ? ['critical', 'Restrictions likely, possibly closures for some vehicles']
        : maxG >= 40 || maxW >= 30 ? ['serious', 'Wind warnings and restrictions on high-profile vehicles likely']
          : maxG >= 30 ? ['warn', 'Wind warnings possible'] : ['good', 'No wind problems expected'];
      bridge = `<section class="wxd-card" aria-label="Bay Bridge wind"><h2 class="sc label">Bay Bridge Wind</h2>
        <p><span class="lvl lvl-${level[0]}"><i aria-hidden="true"></i>${esc(level[1])}</span></p>
        <p class="wxd-note">Now ${Math.round(bw.current.wind_speed_10m)} mph ${esc(H.compass(bw.current.wind_direction_10m))}, gusts ${Math.round(bw.current.wind_gusts_10m)}.
          Strongest ahead in the next 24 hours: gusts to ${Math.round(peak)} mph around ${esc(H.clock(at))}; this is a forecast guide; the Maryland Transportation Authority sets the actual restrictions.
          <a href="https://mdta.maryland.gov/" target="_blank" rel="noopener">Maryland Transportation Authority</a></p></section>`;
    }

    // Each place.
    const cards = SPOTS.map((s, k) => {
      const tides = nextTides(m.tides[s.tide]);
      const wt = m.temps[s.temp];
      const w = m.wind[k];
      const wv = waveFor[s.k];
      const wvI = nowIdx(wv);
      const rows = [];
      if (w && w.current) rows.push(`<tr><th scope="row">Wind</th><td>${esc(H.compass(w.current.wind_direction_10m))} ${Math.round(w.current.wind_speed_10m)} mph (${kt(w.current.wind_speed_10m)} kt), gusts ${Math.round(w.current.wind_gusts_10m)} mph</td></tr>`);
      if (wv && wvI >= 0 && Array.isArray(wv.hourly.wave_height) && typeof wv.hourly.wave_height[wvI] === 'number') {
        const later = Math.max(...wv.hourly.wave_height.slice(wvI, wvI + 12).filter((x) => typeof x === 'number'));
        rows.push(`<tr><th scope="row">Waves</th><td>${wv.hourly.wave_height[wvI].toFixed(1)} ft every ${Math.round(wv.hourly.wave_period[wvI])} s; up to ${later.toFixed(1)} ft in the next 12 hours</td></tr>`);
      }
      if (wt) rows.push(`<tr><th scope="row">Water</th><td>${H.deg(wt.v)}${s.temp !== s.tide ? ' <span class="muted">(nearest gauge)</span>' : ''}</td></tr>`);
      if (tides.length) rows.push(`<tr><th scope="row">Tides${s.tideName ? `<div class="muted">${esc(s.tideName)}</div>` : ''}</th><td>${tides.map((t) => `${t.type === 'H' ? 'High' : 'Low'} ${esc(tideTime(t.t))}${tideDay(t.t)} (${Number(t.v).toFixed(1)} ft)`).join('<br>')}</td></tr>`);
      return `<section class="wxd-card" aria-label="${esc(s.name)}"><h2 class="sc label">${esc(s.name)}</h2>
        <table class="wxd-table cond"><tbody>${rows.join('') || '<tr><td class="muted">Not available right now.</td></tr>'}</tbody></table></section>`;
    }).join('');

    // NWS text forecasts for the Bay and the ocean.
    const zfc = Object.entries(ZONES).map(([z, name]) => {
      const p = m.zfc[z];
      if (!p || !p.periods) return '';
      return `<details class="wxa-zone"><summary><b>${esc(name)}</b></summary>${p.periods.slice(0, 4).map((x) => `<p><b>${esc(x.name)}:</b> ${esc(x.detailedForecast)}</p>`).join('')}</details>`;
    }).join('');

    const month = new Date().getMonth() + 1;
    el.innerHTML = `${adv}${bridge}${cards}
      <section class="wxd-card" aria-label="Marine forecasts"><h2 class="sc label">Official Marine Forecasts</h2>${zfc || '<p class="muted">Not available right now.</p>'}</section>
      <section class="wxd-card" aria-label="Swimming"><h2 class="sc label">Swimming &amp; Water Quality</h2>
        <p>Beach closures and bacteria advisories: <a href="https://mde.maryland.gov/programs/Water/MHB/Pages/Maryland-Healthy-Beaches-Home.aspx" target="_blank" rel="noopener">Maryland Healthy Beaches</a>.
        ${month >= 6 && month <= 9 ? 'Sea nettles (jellyfish) are common in the Bay from June to September, especially in saltier water south of the Bay Bridge; no official daily forecast is published.' : 'Jellyfish season in the Bay runs about June to September.'}</p>
      </section>
      <p class="wxd-src">Tides and water temperatures: NOAA Tides &amp; Currents · Waves: Open-Meteo Marine · Marine forecasts and advisories: National Weather Service · Wind: Open-Meteo.</p>`;
  }

  // ======================================================================== taps
  document.addEventListener('click', (e) => {
    const d = e.target.closest('[data-wxa-day]');
    if (d) { actDay = d.dataset.wxaDay; window.BDWeather.redraw(); }
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-wxa-prefs]');
    if (!f) return;
    e.preventDefault();
    const fd = new FormData(f);
    const n = (k, lo, hi, def) => { const v = Math.round(Number(fd.get(k))); return Number.isFinite(v) && v >= lo && v <= hi ? v : def; };
    const p = {
      walk: { label: String(fd.get('label') || 'Morning walk').slice(0, 40), start: n('start', 0, 23, 6), end: n('end', 0, 23, 10), minutes: n('minutes', 15, 300, 90), cold: fd.get('cold') === 'on' },
      school: { on: fd.get('school') === 'on', leave: String(fd.get('leave') || ''), recess: String(fd.get('recess') || ''), pickup: String(fd.get('pickup') || '') },
      acts: fd.getAll('act').map(String),
    };
    if (p.walk.end <= p.walk.start) p.walk.end = Math.min(23, p.walk.start + 2);
    try { await savePrefs(p); window.BDApp.toast('Saved'); window.BDWeather.redraw(); } catch { window.BDApp.toast('Couldn’t save. Try again when online.'); }
  });

  window.BDWxMore = { activities, fillWeekend, marineShell, fillMarine, loadPrefs, savePrefs, cachedPrefs, rate, hourScore, ACTS };
})();

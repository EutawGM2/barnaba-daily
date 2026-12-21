// Barnaba Daily: the Weather tab's Allergy & Air outlook (on the Overview page). Plain JavaScript, no build step.
// Air quality: the official daily forecast for the nearest reporting area (for Severna Park, Metro Baltimore, written
// by the Maryland Department of the Environment), which the ingest job copies from AirNow (ingest/airquality.py) and
// the Worker serves at /api/weather/air. Days without an official forecast use Open-Meteo's model.
// Pollen: there is no free US pollen count, so it's an estimate: the usual central-Maryland season for trees, grass
// and weeds, adjusted for each day's forecast (rain washes pollen out, warm dry breezy days release more). Labeled so.
(() => {
  'use strict';

  const H = () => window.BDWeather.H;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DAYS = 5;

  // ---------- pollen estimate ----------
  // Typical levels on a 0–12 scale through the year in central Maryland, as [month, day, level] points.
  const SEASON = {
    tree: [[1, 1, 0], [2, 10, 0], [3, 1, 3], [3, 20, 6], [4, 5, 9.5], [4, 20, 11], [5, 5, 10], [5, 20, 6], [6, 10, 2], [6, 30, 0], [12, 31, 0]],
    grass: [[1, 1, 0], [4, 15, 0], [5, 5, 4], [5, 25, 8.5], [6, 10, 8], [6, 30, 5], [7, 20, 3], [8, 15, 2], [9, 15, 2.5], [10, 15, 0], [12, 31, 0]],
    weed: [[1, 1, 0], [7, 25, 0], [8, 15, 4], [9, 1, 8.5], [9, 15, 9], [10, 1, 5], [10, 20, 1.5], [11, 5, 0], [12, 31, 0]],
  };
  const KIND = { tree: 'Trees', grass: 'Grass', weed: 'Weeds (ragweed)' };
  const NOUN = { tree: 'tree', grass: 'grass', weed: 'ragweed' };
  const WHO = { tree: 'oak, maple, birch and other trees', grass: 'grasses', weed: 'ragweed' };
  const doy = (y, m, d) => (Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 864e5;
  function base(kind, date) {
    const [y, m, d] = date.split('-').map(Number), t = doy(y, m, d), pts = SEASON[kind];
    for (let i = 1; i < pts.length; i++) {
      const a = doy(y, pts[i - 1][0], pts[i - 1][1]), b = doy(y, pts[i][0], pts[i][1]);
      if (t <= b) return pts[i - 1][2] + (pts[i][2] - pts[i - 1][2]) * ((t - a) / (b - a || 1));
    }
    return 0;
  }
  function pollenWord(v) {
    return v < 0.5 ? 'None' : v < 2.5 ? 'Low' : v < 4.9 ? 'Low-medium' : v < 7.3 ? 'Medium' : v < 9.7 ? 'Medium-high' : 'High';
  }
  const pollenLevel = (v) => (v < 4.9 ? 'good' : v < 7.3 ? 'warn' : v < 9.7 ? 'serious' : 'critical');
  // When each season usually starts, for the "dormant" note.
  function nextSeason(date) {
    const md = date.slice(5);
    if (md < '02-10' || md > '11-05') return 'Tree pollen usually starts in mid-February, often a little earlier after a warm spell.';
    if (md > '06-30' && md < '07-25') return 'Ragweed season usually starts in mid-August.';
    return 'Cold weather is keeping pollen out of the air.';
  }

  // One day's estimate from the forecast's daily numbers.
  function pollenDay(d, i) {
    const date = d.time[i], hi = d.temperature_2m_max[i], lo = d.temperature_2m_min[i];
    const rain = d.precipitation_sum[i] || 0, pop = d.precipitation_probability_max[i] || 0, wind = d.wind_speed_10m_max[i] || 0;
    const out = {}, why = [];
    for (const k of Object.keys(SEASON)) {
      let v = base(k, date);
      if (k === 'tree' && v < 3 && date.slice(5) >= '02-01' && date.slice(5) < '04-01' && hi >= 60) { v += 2; } // a warm spell wakes maples and elms
      if (k === 'tree' ? hi < 45 : hi < 55) v *= 0.4; else if (k === 'tree' ? hi < 55 : hi < 65) v *= 0.75; else if (hi >= 75) v *= 1.1;
      if (lo <= 28 && v > 0) v *= 0.8;
      out[k] = v;
    }
    let f = 1;
    if (rain >= 0.25) { f = 0.35; why.push('a soaking rain should wash pollen out of the air'); }
    else if (rain >= 0.1) { f = 0.55; why.push('rain should keep pollen down'); }
    else if (pop >= 60 && rain >= 0.03) { f = 0.75; why.push('showers should help a little'); }
    else if (wind >= 15 && hi >= 60) { f = 1.15; why.push('dry and breezy, so pollen travels far'); }
    else if (hi >= 70 && pop < 30) { f = 1.1; why.push('warm and dry, a high-release day'); }
    for (const k of Object.keys(out)) out[k] = Math.min(12, Math.round(out[k] * f * 10) / 10);
    const top = Object.keys(out).sort((a, b) => out[b] - out[a])[0];
    const v = out[top];
    if (v >= 0.5 && !why.length && (top === 'tree' ? hi < 55 : hi < 65)) why.push('cool weather slows the release');
    return { date, v, top: v >= 0.5 ? top : null, parts: out, word: pollenWord(v), level: pollenLevel(v), why };
  }

  // ---------- air quality ----------
  const AIR_KEY = 'bd-wx-air', AIR_FRESH = 30 * 60 * 1000;
  let air = null;
  try { air = JSON.parse(localStorage.getItem(AIR_KEY)); } catch { air = null; }
  async function loadAir(force) {
    if (!force && air && Date.now() - air.at < AIR_FRESH) return air;
    try {
      const r = await fetch('/api/weather/air', { cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      air = { at: Date.now(), data: await r.json() };
      try { localStorage.setItem(AIR_KEY, JSON.stringify(air)); } catch { /* full */ }
    } catch { /* offline: keep the last copy */ }
    return air;
  }
  // The nearest reporting area within about 60 miles.
  function nearest(place) {
    const areas = (air && air.data && air.data.areas) || [];
    let best = null, bd = Infinity;
    for (const a of areas) {
      const dy = (a.lat - place.lat) * 111, dx = (a.lon - place.lon) * 111 * Math.cos(place.lat * Math.PI / 180);
      const km = Math.hypot(dx, dy);
      if (km < bd) { bd = km; best = a; }
    }
    return bd <= 100 ? best : null;
  }
  const POLL = { 'PM2.5': 'fine particles (smoke, soot)', PM10: 'dust', OZONE: 'ozone (smog)', O3: 'ozone (smog)', NO2: 'nitrogen dioxide', CO: 'carbon monoxide' };
  const catLevel = (c) => (/^good/i.test(c) ? 'good' : /^moderate/i.test(c) ? 'warn' : /sensitive|^unhealthy$/i.test(c) ? 'serious' : /unhealthy|hazard/i.test(c) ? 'critical' : 'good');
  // Open-Meteo's highest hourly AQI on a date, for days the official forecast doesn't cover.
  function modelAqi(data, date) {
    const a = data.aq && data.aq.hourly;
    if (!a || !a.time) return null;
    const v = a.time.map((t, i) => (t.startsWith(date) ? a.us_aqi[i] : null)).filter((x) => typeof x === 'number');
    return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null; // a daily average, like the official forecasts
  }
  function airDay(data, area, date) {
    const f = area && area.days.find((x) => x.date === date);
    if (f) {
      const aqi = typeof f.aqi === 'number' && f.aqi >= 0 ? f.aqi : null;
      return { official: true, aqi, cat: f.cat || (aqi !== null ? H().aqiWord(aqi) : ''), level: catLevel(f.cat || ''), what: POLL[f.pollutant] || f.pollutant, action: f.action };
    }
    const m = modelAqi(data, date);
    if (m === null) return null;
    const w = H().aqiWord(m);
    return { official: false, aqi: m, cat: w, level: catLevel(w), what: '', action: false };
  }

  // ---------- the card ----------
  function outlook(data) {
    const fc = data.fc, fx = H().frame(fc), d = fc.daily, area = nearest(data.place);
    const days = [];
    for (let i = fx.today; i < Math.min(d.time.length, fx.today + DAYS); i++) {
      days.push({ i, date: d.time[i], pollen: pollenDay(d, i), air: airDay(data, area, d.time[i]) });
    }
    return { days, area };
  }
  const dayLabel = (o, k) => (k === 0 ? 'Today' : k === 1 ? 'Tomorrow' : H().dayName(o.date, true));
  const dot = (level, text) => `<span class="lvl lvl-${level}"><i aria-hidden="true"></i>${esc(text)}</span>`;

  function render(data) {
    const { days, area } = outlook(data);
    if (!days.length) return '';
    const t = days[0], p = t.pollen;
    const pollenLine = p.top
      ? `Pollen ${p.word.toLowerCase()}, mostly ${WHO[p.top]}${p.why.length ? ` (${p.why[0]})` : ''}.`
      : `Pollen: none in the air this time of year. ${nextSeason(t.date)}`;
    const airLine = t.air
      ? `Air ${t.air.cat.toLowerCase()}${t.air.aqi !== null ? ` (AQI ${t.air.aqi})` : ''}${t.air.what && t.air.level !== 'good' ? `, from ${t.air.what}` : ''}.`
      : 'Air-quality forecast not available.';
    const notes = [];
    let headsUp = false, relief = false;
    days.forEach((o, k) => {
      if (o.air && o.air.action) notes.push(`${dayLabel(o, k)} is an Air Quality Action Day: drive less, refuel after dark, and hold off on mowing with gas equipment if you can.`);
      if (o.air && k > 0 && (o.air.official ? o.air.level !== 'good' : ['serious', 'critical'].includes(o.air.level))) {
        notes.push(`${dayLabel(o, k)}: ${o.air.cat.toLowerCase()} air${o.air.what ? ` from ${o.air.what}` : ''}${o.air.level === 'warn' ? '. Fine for most people; if smoke or haze bothers you, keep long, hard workouts short.' : '. People with asthma or heart and lung conditions should limit long or hard effort outside.'}`);
      }
      const prev = days[k - 1] && days[k - 1].pollen;
      if (k > 0 && o.pollen.top && o.pollen.level !== 'good' && prev && prev.level === 'good' && !headsUp) {
        headsUp = true;
        notes.push(`${dayLabel(o, k)}: ${o.pollen.word.toLowerCase()} ${NOUN[o.pollen.top]} pollen. If you take allergy medicine, start it the night before.`);
      }
      if (k > 0 && prev && prev.level !== 'good' && o.pollen.v <= prev.v * 0.6 && o.pollen.why.length && !relief) {
        relief = true;
        notes.push(`${dayLabel(o, k)} brings relief: ${o.pollen.why[0]}.`);
      }
    });
    if (p.level !== 'good' && p.top) notes.unshift('Pollen is highest from early morning to midday. Shower and change after yard work, and keep windows closed overnight.');
    const rows = days.map((o, k) => {
      const pp = o.pollen;
      const a = o.air;
      return `<tr><th scope="row">${esc(dayLabel(o, k))}</th>
        <td>${dot(pp.level, pp.word)}${pp.top ? `<div class="muted">${esc(KIND[pp.top])}</div>` : ''}</td>
        <td>${a ? `${dot(a.level, a.aqi !== null ? `${a.aqi} · ${a.cat}` : a.cat)}${a.action ? ' <b>Action Day</b>' : ''}<div class="muted">${esc(a.official ? (a.what && a.level !== 'good' ? `Forecast · ${a.what}` : 'Official forecast') : 'Model estimate')}</div>` : '<span class="muted">–</span>'}</td></tr>`;
    }).join('');
    const y = area && area.yesterday;
    const yLine = y && typeof y.aqi === 'number' ? `<p class="wxd-src">Yesterday in ${esc(area.name)}: AQI ${esc(y.aqi)}, ${esc(String(y.cat).toLowerCase())}${POLL[y.pollutant] ? `, mostly ${esc(POLL[y.pollutant])}` : ''}.</p>` : '';
    const disc = area && area.discussion
      ? `<details class="wxd-list"><summary>Forecaster’s discussion · ${esc(area.source || 'state forecasters')}</summary><p>${esc(area.discussion)}</p></details>` : '';
    return `<h2 class="sc label">Allergy &amp; Air Outlook</h2>
      <p class="wxd-lede"><b>Today:</b> ${esc(pollenLine)} ${esc(airLine)}</p>
      <table class="wxd-table wxal"><thead><tr><th scope="col">Day</th><th scope="col">Pollen</th><th scope="col">Air quality</th></tr></thead><tbody>${rows}</tbody></table>
      ${notes.length ? `<ul class="wxa-notes">${notes.slice(0, 4).map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      ${disc}${yLine}
      <p class="wxd-src">Air: ${area ? `official forecast for ${esc(area.name)} from ${esc(area.source || 'state forecasters')} via AirNow (EPA)` : 'AirNow (EPA)'}; days without one use Open-Meteo’s model.
        Pollen: an estimate from the usual Maryland season and this forecast, not a measured count (no free US pollen count exists).</p>`;
  }

  function shell(data) {
    let inner = '';
    try { inner = render(data); } catch { inner = ''; }
    return `<section class="wxd-card" id="wx-allergy" aria-label="Allergy and air outlook">${inner}</section>`;
  }
  let lastData = null;
  async function fill(data, force) {
    lastData = data;
    const before = air && air.at;
    await loadAir(force);
    if (lastData !== data || (air && air.at) === before) return;
    const box = document.getElementById('wx-allergy');
    if (box) { try { box.innerHTML = render(data); } catch { /* keep what's there */ } }
  }
  // Today's pollen for the Overview table and the walk card.
  function today(data, di) {
    return pollenDay(data.fc.daily, di ?? H().frame(data.fc).today);
  }

  window.BDWxAir = { shell, fill, today, KIND, WHO };
})();

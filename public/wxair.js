// Barnaba Daily: the Weather tab's Air Quality outlook (on the Overview page). Plain JavaScript, no build step.
// Air quality: the official daily forecast for the nearest reporting area (for Severna Park, Metro Baltimore, written
// by the Maryland Department of the Environment), which the ingest job copies from AirNow (ingest/airquality.py) and
// the Worker serves at /api/weather/air. Days without an official forecast use Open-Meteo's model.
// (No free US pollen count exists, so pollen isn't shown.)
(() => {
  'use strict';

  const H = () => window.BDWeather.H;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DAYS = 5;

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
      days.push({ i, date: d.time[i], air: airDay(data, area, d.time[i]) });
    }
    return { days, area };
  }
  const dayLabel = (o, k) => (k === 0 ? 'Today' : k === 1 ? 'Tomorrow' : H().dayName(o.date, true));
  const dot = (level, text) => `<span class="lvl lvl-${level}"><i aria-hidden="true"></i>${esc(text)}</span>`;

  function render(data) {
    const { days, area } = outlook(data);
    if (!days.length || !days.some((o) => o.air)) return '';
    const t = days[0];
    const airLine = t.air
      ? `${t.air.cat}${t.air.aqi !== null ? ` (AQI ${t.air.aqi})` : ''}${t.air.what && t.air.level !== 'good' ? `, from ${t.air.what}` : ''}.`
      : 'No forecast yet.';
    const notes = [];
    days.forEach((o, k) => {
      if (o.air && o.air.action) notes.push(`${dayLabel(o, k)} is an Air Quality Action Day: drive less, refuel after dark, and hold off on mowing with gas equipment if you can.`);
      if (o.air && (o.air.official ? o.air.level !== 'good' : ['serious', 'critical'].includes(o.air.level))) {
        notes.push(`${dayLabel(o, k)}: ${o.air.cat.toLowerCase()} air${o.air.what ? ` from ${o.air.what}` : ''}${o.air.level === 'warn' ? '. Fine for most people; if smoke or haze bothers you, keep long, hard workouts short.' : '. People with asthma or heart and lung conditions should limit long or hard effort outside.'}`);
      }
    });
    const rows = days.map((o, k) => {
      const a = o.air;
      return `<tr><th scope="row">${esc(dayLabel(o, k))}</th>
        <td>${a ? `${dot(a.level, a.aqi !== null ? `${a.aqi} · ${a.cat}` : a.cat)}${a.action ? ' <b>Action Day</b>' : ''}` : '<span class="muted">–</span>'}</td>
        <td class="muted">${a ? esc(a.official ? (a.what && a.level !== 'good' ? `Forecast · ${a.what}` : 'Official forecast') : 'Model estimate') : ''}</td></tr>`;
    }).join('');
    const y = area && area.yesterday;
    const yLine = y && typeof y.aqi === 'number' ? `<p class="wxd-src">Yesterday in ${esc(area.name)}: AQI ${esc(y.aqi)}, ${esc(String(y.cat).toLowerCase())}${POLL[y.pollutant] ? `, mostly ${esc(POLL[y.pollutant])}` : ''}.</p>` : '';
    const disc = area && area.discussion
      ? `<details class="wxd-list"><summary>Forecaster’s discussion · ${esc(area.source || 'state forecasters')}</summary><p>${esc(area.discussion)}</p></details>` : '';
    return `<h2 class="sc label">Air Quality Outlook</h2>
      <p class="wxd-lede"><b>Today:</b> ${esc(airLine)}</p>
      <table class="wxd-table wxal"><thead><tr><th scope="col">Day</th><th scope="col">Air quality</th><th scope="col"></th></tr></thead><tbody>${rows}</tbody></table>
      ${notes.length ? `<ul class="wxa-notes">${notes.slice(0, 4).map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      ${disc}${yLine}
      <p class="wxd-src">${area ? `Official forecast for ${esc(area.name)} from ${esc(area.source || 'state forecasters')} via AirNow (EPA)` : 'AirNow (EPA)'}; days without one use Open-Meteo’s model.</p>`;
  }

  function shell(data) {
    let inner = '';
    try { inner = render(data); } catch { inner = ''; }
    return `<section class="wxd-card" id="wx-air" aria-label="Air quality outlook">${inner}</section>`;
  }
  let lastData = null;
  async function fill(data, force) {
    lastData = data;
    const before = air && air.at;
    await loadAir(force);
    if (lastData !== data || (air && air.at) === before) return;
    const box = document.getElementById('wx-air');
    if (box) { try { box.innerHTML = render(data); } catch { /* keep what's there */ } }
  }

  window.BDWxAir = { shell, fill };
})();

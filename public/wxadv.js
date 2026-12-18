// Barnaba Daily: the Weather tab's Advanced page. Plain JavaScript, no build step.
//  • Models: today's forecast from several weather models side by side, with the official NWS numbers, how much
//    they agree, why they disagree, and what changed since yesterday's runs (Open-Meteo, NWS).
//  • Accuracy: how close each model's forecasts came at this spot over the last 30 days (Open-Meteo keeps each
//    model's earlier runs; the "actual" weather is Open-Meteo's analysis of what happened).
//  • History: normals, records, this year so far, frost dates, drought, the biggest days since 1940 and the long-term
//    trend, from the ERA5 reanalysis (Open-Meteo archive). That takes about 30 seconds the first time, so the phone
//    keeps the summary for a month. Plus looking up any date; saved dates live in D1, never in this file.
(() => {
  'use strict';

  const W = () => window.BDWeather.H;
  const M = () => window.BDWxMore;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const getJson = (u, opts) => fetch(u, opts).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));
  // The free archive allows only so much per minute; right after the big history pull it may say "busy" (429).
  // Wait and try again rather than give up.
  async function getJsonPatient(u, onWait) {
    for (let k = 0; ; k++) {
      const r = await fetch(u);
      if (r.ok) return r.json();
      if (r.status !== 429 || k >= 3) throw new Error(`HTTP ${r.status}`);
      if (onWait) onWait();
      await new Promise((ok) => setTimeout(ok, 20000));
    }
  }
  const U = 'temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FNew_York';
  const LS = { get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full */ } } };
  const nyDate = (ms = Date.now()) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const addDays = (iso, n) => { const t = new Date(`${iso}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const median = (a) => { const s = a.filter((x) => x !== null && x !== undefined).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const r0 = (x) => (x === null || x === undefined ? null : Math.round(x));
  const inch = (x) => (x === null || x === undefined ? '—' : x < 0.005 ? '0' : x < 0.1 ? x.toFixed(2).replace(/^0/, '') : x.toFixed(1));
  const LV = ['good', 'warn', 'critical'];

  // ======================================================================== the models
  const MODELS = [
    { k: 'nws', name: 'NWS official', use: 'The National Weather Service forecast for this spot' },
    { k: 'ncep_nbm_conus', name: 'National Blend', use: 'NOAA’s blend of many models' },
    { k: 'gfs_hrrr', name: 'HRRR', use: 'High resolution, next 2 days' },
    { k: 'gfs_seamless', name: 'GFS', use: 'US global model' },
    { k: 'ecmwf_ifs025', name: 'ECMWF', use: 'European global model' },
    { k: 'ecmwf_aifs025_single', name: 'ECMWF AI', use: 'European AI model' },
    { k: 'icon_seamless', name: 'ICON', use: 'German model' },
    { k: 'gem_seamless', name: 'GEM', use: 'Canadian model' },
    { k: 'ukmo_seamless', name: 'UK Met Office', use: 'British model' },
  ];
  const OM_MODELS = MODELS.filter((m) => m.k !== 'nws');
  // Models with earlier runs kept, for "what changed" and accuracy.
  const PREV = ['ncep_nbm_conus', 'gfs_hrrr', 'gfs_seamless', 'ecmwf_ifs025', 'icon_seamless', 'gem_seamless'];
  const nameOf = (k) => (MODELS.find((m) => m.k === k) || {}).name || k;

  async function modelDaily(p) {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&${U}&forecast_days=8&models=${OM_MODELS.map((m) => m.k).join(',')}`
      + '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum';
    const j = await getJson(u);
    const out = {};
    for (const m of OM_MODELS) {
      out[m.k] = j.daily.time.map((t, i) => ({ hi: j.daily[`temperature_2m_max_${m.k}`]?.[i] ?? null, lo: j.daily[`temperature_2m_min_${m.k}`]?.[i] ?? null,
        rain: j.daily[`precipitation_sum_${m.k}`]?.[i] ?? null, snow: j.daily[`snowfall_sum_${m.k}`]?.[i] ?? null }));
    }
    return { days: j.daily.time, out };
  }
  // The NWS forecast grid: periods like "2026-12-18T12:00:00+00:00/PT13H", added up by New York date.
  async function nwsDaily(p, days) {
    const pt = await getJson(`https://api.weather.gov/points/${p.lat.toFixed(4)},${p.lon.toFixed(4)}`, { headers: { Accept: 'application/geo+json' } });
    const g = await getJson(pt.properties.forecastGridData, { headers: { Accept: 'application/geo+json' } });
    const gp = g.properties;
    const byDay = (key, how) => {
      const m = {};
      for (const v of (gp[key] && gp[key].values) || []) {
        if (v.value === null) continue;
        const day = nyDate(Date.parse(v.validTime.split('/')[0]));
        m[day] = how === 'sum' ? (m[day] || 0) + v.value : how === 'max' ? Math.max(m[day] ?? -999, v.value) : Math.min(m[day] ?? 999, v.value);
      }
      return m;
    };
    const hi = byDay('maxTemperature', 'max'), lo = byDay('minTemperature', 'min'), qp = byDay('quantitativePrecipitation', 'sum'), sn = byDay('snowfallAmount', 'sum');
    const f = (c) => (c === undefined ? null : c * 1.8 + 32), mm = (x) => (x === undefined ? null : x / 25.4);
    return { rows: days.map((d) => ({ hi: f(hi[d]), lo: f(lo[d]), rain: mm(qp[d]), snow: mm(sn[d]) })), county: pt.properties.county || '' };
  }
  // Earlier runs: the forecast each model made 1 and 3 days before, for the last 30 days and the coming week.
  async function prevRuns(p) {
    const v = ['temperature_2m', 'temperature_2m_previous_day1', 'temperature_2m_previous_day3', 'precipitation', 'precipitation_previous_day1', 'snowfall', 'snowfall_previous_day1'];
    const u = `https://previous-runs-api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&${U}&past_days=31&forecast_days=8&models=${PREV.join(',')}&hourly=${v.join(',')}`;
    const j = await getJson(u);
    const h = j.hourly, days = [...new Set(h.time.map((t) => t.slice(0, 10)))];
    const idx = {}; h.time.forEach((t, i) => { (idx[t.slice(0, 10)] = idx[t.slice(0, 10)] || []).push(i); });
    const out = {};
    for (const m of PREV) {
      const col = (name) => h[`${name}_${m}`] || [];
      out[m] = {};
      for (const d of days) {
        const ii = idx[d]; if (ii.length < 24) continue;
        const agg = (name, how) => { const xs = ii.map((i) => col(name)[i]).filter((x) => x !== null && x !== undefined); if (xs.length < 20) return null; return how === 'max' ? Math.max(...xs) : how === 'min' ? Math.min(...xs) : xs.reduce((a, b) => a + b, 0); };
        out[m][d] = {
          hi: agg('temperature_2m', 'max'), lo: agg('temperature_2m', 'min'), rain: agg('precipitation', 'sum'), snow: agg('snowfall', 'sum'),
          hi1: agg('temperature_2m_previous_day1', 'max'), lo1: agg('temperature_2m_previous_day1', 'min'), rain1: agg('precipitation_previous_day1', 'sum'), snow1: agg('snowfall_previous_day1', 'sum'),
          hi3: agg('temperature_2m_previous_day3', 'max'), lo3: agg('temperature_2m_previous_day3', 'min'),
        };
      }
    }
    return out;
  }
  async function actuals(p, from, to) {
    const j = await getJson(`https://historical-forecast-api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&${U}&start_date=${from}&end_date=${to}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum`);
    const out = {}; j.daily.time.forEach((d, i) => { out[d] = { hi: j.daily.temperature_2m_max[i], lo: j.daily.temperature_2m_min[i], rain: j.daily.precipitation_sum[i] }; });
    return out;
  }

  // How much the models agree on one day, and why not.
  function agreement(rows, di) {
    const vals = (f) => rows.filter((r) => r.v && r.v[f] !== null && r.v[f] !== undefined).map((r) => [r.m, r.v[f]]);
    const hi = vals('hi'), rain = vals('rain'), snow = vals('snow');
    const why = [];
    let lvl = 0;
    if (hi.length >= 3) {
      const s = hi.slice().sort((a, b) => a[1] - b[1]), spread = s[s.length - 1][1] - s[0][1];
      if (spread >= 10) lvl = 2; else if (spread >= 6) lvl = 1;
      if (spread >= 6) why.push(`Highs range from ${r0(s[0][1])}° (${nameOf(s[0][0])}) to ${r0(s[s.length - 1][1])}° (${nameOf(s[s.length - 1][0])}).`);
    }
    const split = (list, wetAt, dryAt, unit, noun) => {
      const wet = list.filter((x) => x[1] >= wetAt), dry = list.filter((x) => x[1] < dryAt);
      if (!wet.length || !dry.length) return;
      const l = Math.min(wet.length, dry.length) >= 2 ? 2 : 1;
      lvl = Math.max(lvl, l);
      const lo = Math.min(...wet.map((x) => x[1])), hi2 = Math.max(...wet.map((x) => x[1]));
      why.push(`${noun}: ${wet.map((x) => nameOf(x[0])).join(', ')} bring ${inch(lo)}${lo !== hi2 ? `–${inch(hi2)}` : ''}${unit}; ${dry.map((x) => nameOf(x[0])).join(', ')} keep${dry.length === 1 ? 's' : ''} it ${noun === 'Snow' ? 'snow-free' : 'mostly dry'}.`);
    };
    split(rain, 0.25, 0.04, '″', 'Rain');
    split(snow, 1, 0.2, '″', 'Snow');
    let when = '';
    if (lvl > 0) {
      when = di <= 1 ? 'The high-resolution HRRR covers this day, so expect the picture to sharpen with each hourly run.'
        : di === 2 ? 'The high-resolution HRRR starts covering this day tomorrow; agreement usually improves then.'
          : `Models usually come together within about 3 days of the event; check back ${W().dayName(addDays(nyDate(), di - 3), true)}.`;
    }
    return { lvl, why, when };
  }

  let modelDay = 0;
  function modelsHtml(c) {
    const H = W(), days = c.days;
    const rowsFor = (di) => MODELS.map((m) => ({ m: m.k, v: m.k === 'nws' ? (c.nws ? c.nws.rows[di] : null) : c.out[m.k][di] })).filter((r) => r.v && (r.v.hi !== null || r.v.rain !== null));
    const strip = days.slice(0, 7).map((d, i) => {
      const a = agreement(rowsFor(i), i);
      return `<button type="button" role="tab" data-wxv-day="${i}" aria-selected="${modelDay === i}"><span class="lvl lvl-${LV[a.lvl]}"><i aria-hidden="true"></i></span>${i === 0 ? 'Today' : H.dayName(d)}</button>`;
    }).join('');
    const rows = rowsFor(modelDay);
    const a = agreement(rows, modelDay);
    const med = (f) => median(rows.filter((r) => r.m !== 'nws').map((r) => r.v[f]));
    const tr = rows.map((r) => `<tr${r.m === 'nws' ? ' class="wxv-nws"' : ''}><th scope="row">${esc(nameOf(r.m))}</th><td>${r.v.hi === null ? '—' : H.deg(r.v.hi)}</td><td>${r.v.lo === null ? '—' : H.deg(r.v.lo)}</td>
      <td>${inch(r.v.rain)}″</td><td>${r.v.snow ? `${inch(r.v.snow)}″` : '—'}</td></tr>`).join('');
    const changes = (c.prev ? changeLines(c.prev, days) : []);
    return `<section class="wxd-card" aria-label="Model comparison"><h2 class="sc label">Model Comparison</h2>
      <div class="seg wxv-days" role="tablist" aria-label="Day">${strip}</div>
      <p class="wxv-conf">Forecast confidence for ${modelDay === 0 ? 'today' : H.dayName(days[modelDay], true)}: <span class="lvl lvl-${LV[a.lvl]}"><i aria-hidden="true"></i>${['High', 'Moderate', 'Low'][a.lvl]}</span>
        <span class="muted">· typical: high ${r0(med('hi'))}°, low ${r0(med('lo'))}°, rain ${inch(med('rain'))}″${med('snow') >= 0.1 ? `, snow ${inch(med('snow'))}″` : ''}</span></p>
      ${a.why.length ? `<ul class="wxa-notes">${a.why.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">The models broadly agree.</p>'}
      ${a.when ? `<p class="wxv-when">${esc(a.when)}</p>` : ''}
      <table class="wxd-table wxv-models"><thead><tr><th>Model</th><th>High</th><th>Low</th><th>Rain</th><th>Snow</th></tr></thead><tbody>${tr}</tbody></table>
      <details class="wxs-hours"><summary>About these models</summary><table class="wxd-table cond"><tbody>${MODELS.map((m) => `<tr><th scope="row">${esc(m.name)}</th><td>${esc(m.use)}</td></tr>`).join('')}
        <tr><th scope="row">NAM</th><td>No longer offered by the free data service.</td></tr></tbody></table></details>
    </section>
    <section class="wxd-card" aria-label="What changed"><h2 class="sc label">Since Yesterday’s Runs</h2>
      ${c.prev ? (changes.length ? `<ul class="wxa-notes">${changes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">No big changes in the coming week since yesterday’s model runs.</p>')
        : c.prevDone ? '<p class="muted">Earlier runs aren’t available right now.</p>' : '<p class="muted">Checking yesterday’s runs…</p>'}
    </section>`;
  }
  // Compare the models' typical (median) numbers now with what the same models said a day ago.
  function changeLines(prev, days) {
    const H = W(), out = [];
    days.slice(0, 7).forEach((d, i) => {
      const now = (f) => median(PREV.map((m) => prev[m][d] && prev[m][d][f]));
      const hi = now('hi'), hi1 = now('hi1'), rn = now('rain'), rn1 = now('rain1'), sn = now('snow'), sn1 = now('snow1');
      const day = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : H.dayName(d, true);
      const bits = [];
      if (hi !== null && hi1 !== null && Math.abs(hi - hi1) >= 4) bits.push(`high ${hi > hi1 ? 'up' : 'down'} to ${r0(hi)}° (was ${r0(hi1)}°)`);
      if (rn !== null && rn1 !== null && Math.abs(rn - rn1) >= 0.2) bits.push(`rain ${rn > rn1 ? 'up' : 'down'} to ${inch(rn)}″ (was ${inch(rn1)}″)`);
      if (sn !== null && sn1 !== null && Math.abs(sn - sn1) >= 1) bits.push(`snow ${sn > sn1 ? 'up' : 'down'} to ${inch(sn)}″ (was ${inch(sn1)}″)`);
      if (bits.length) out.push(`${day}: ${bits.join('; ')}.`);
    });
    return out;
  }

  // ======================================================================== accuracy
  function accuracyHtml(c) {
    if (!c.prev || !c.act) return '<section class="wxd-card"><h2 class="sc label">Forecast Accuracy</h2><p class="muted">Not available right now.</p></section>';
    const dates = Object.keys(c.act).sort();
    const rows = PREV.map((m) => {
      let e1 = 0, n1 = 0, e3 = 0, n3 = 0, hit = 0, nr = 0;
      for (const d of dates) {
        const f = c.prev[m][d], a = c.act[d];
        if (!f || !a || a.hi === null) continue;
        if (f.hi1 !== null && f.lo1 !== null) { e1 += (Math.abs(f.hi1 - a.hi) + Math.abs(f.lo1 - a.lo)) / 2; n1++; }
        if (f.hi3 !== null && f.lo3 !== null) { e3 += (Math.abs(f.hi3 - a.hi) + Math.abs(f.lo3 - a.lo)) / 2; n3++; }
        if (f.rain1 !== null && a.rain !== null) { nr++; if ((f.rain1 >= 0.04) === (a.rain >= 0.04)) hit++; }
      }
      return { m, e1: n1 >= 10 ? e1 / n1 : null, e3: n3 >= 10 ? e3 / n3 : null, hit: nr >= 10 ? Math.round((hit / nr) * 100) : null, n: n1 };
    }).filter((r) => r.e1 !== null).sort((a, b) => a.e1 - b.e1);
    if (!rows.length) return '<section class="wxd-card"><h2 class="sc label">Forecast Accuracy</h2><p class="muted">Not enough history yet.</p></section>';
    const best = rows[0], best3 = rows.filter((r) => r.e3 !== null).sort((a, b) => a.e3 - b.e3)[0];
    const tr = rows.map((r) => `<tr><th scope="row">${esc(nameOf(r.m))}</th><td>${r.e1.toFixed(1)}°</td><td>${r.e3 === null ? '—' : `${r.e3.toFixed(1)}°`}</td><td>${r.hit === null ? '—' : `${r.hit}%`}</td></tr>`).join('');
    return `<section class="wxd-card" aria-label="Forecast accuracy"><h2 class="sc label">Forecast Accuracy Here</h2>
      <p>Over the last ${best.n} days, <b>${esc(nameOf(best.m))}</b> came closest a day ahead, off by ${best.e1.toFixed(1)}° on average${best3 && best3.m !== best.m ? `; <b>${esc(nameOf(best3.m))}</b> did best three days out (${best3.e3.toFixed(1)}°)` : ''}.</p>
      <table class="wxd-table wxv-acc"><thead><tr><th>Model</th><th>Off by, 1 day ahead</th><th>3 days ahead</th><th>Rain or dry called right</th></tr></thead><tbody>${tr}</tbody></table>
      <p class="wxd-src">“Off by” averages the miss on the high and the low. Actual weather: Open-Meteo’s analysis of what happened at this spot. Rain counts as 0.04″ or more. The NWS doesn’t publish its past forecasts, so it isn’t scored.</p>
    </section>`;
  }

  // ======================================================================== history
  const doy = (iso) => { const t = Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)); const leap = +iso.slice(0, 4) % 4 === 0; let n = Math.round((t - Date.UTC(+iso.slice(0, 4), 0, 1)) / 864e5); if (!leap && n >= 59) n++; return n; }; // 0..365, Feb 29 = 59
  const doyLabel = (n) => new Date(Date.UTC(2000, 0, 1 + Math.round(n))).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  // Everything worth keeping from 85 years of daily weather, in a few kilobytes.
  function summarize(j) {
    const d = j.daily, n = d.time.length;
    const N = Array.from({ length: 366 }, () => ({ hi: 0, lo: 0, rain: 0, snow: 0, c: 0, rhi: -999, rhiY: 0, rlo: 999, rloY: 0 }));
    const years = {};
    const tops = { snow: [], rain: [], hot: [], cold: [] };
    for (let i = 0; i < n; i++) {
      const t = d.time[i], y = +t.slice(0, 4), k = doy(t), hi = d.temperature_2m_max[i], lo = d.temperature_2m_min[i], rn = d.precipitation_sum[i] || 0, sn = d.snowfall_sum[i] || 0;
      if (hi === null || lo === null) continue;
      const s = N[k];
      if (y >= 1991 && y <= 2020) { s.hi += hi; s.lo += lo; s.rain += rn; s.snow += sn; s.c++; }
      if (hi > s.rhi) { s.rhi = hi; s.rhiY = y; }
      if (lo < s.rlo) { s.rlo = lo; s.rloY = y; }
      const Y = years[y] = years[y] || { t: 0, c: 0, last: null, first: null };
      Y.t += (hi + lo) / 2; Y.c++;
      if (lo <= 32) { if (k < 182) Y.last = k; else if (Y.first === null) Y.first = k; }
      tops.snow.push([sn, t]); tops.rain.push([rn, t]); tops.hot.push([hi, t]); tops.cold.push([lo, t]);
    }
    const top = (a, desc, gap = 3) => { a.sort((x, y) => (desc ? y[0] - x[0] : x[0] - y[0])); const out = []; for (const x of a) { if (out.every((o) => Math.abs(Date.parse(o[1]) - Date.parse(x[1])) > gap * 864e5)) out.push([Math.round(x[0] * 10) / 10, x[1]]); if (out.length === 5) break; } return out; };
    // smooth the 30-year daily normals over ±7 days
    const sm = (f) => N.map((_, k) => { let s = 0, c = 0; for (let o = -7; o <= 7; o++) { const q = N[(k + o + 366) % 366]; if (q.c) { s += q[f] / q.c; c++; } } return Math.round((s / Math.max(1, c)) * 100) / 100; });
    const normal = { hi: sm('hi'), lo: sm('lo'), rain: N.map((q) => (q.c ? Math.round((q.rain / q.c) * 1000) / 1000 : 0)), snow: N.map((q) => (q.c ? Math.round((q.snow / q.c) * 1000) / 1000 : 0)) };
    const normYears = Object.entries(years).filter(([y]) => y >= 1991 && y <= 2020);
    const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    const frost = { last: avg(normYears.map(([, v]) => v.last).filter((x) => x !== null)), first: avg(normYears.map(([, v]) => v.first).filter((x) => x !== null)) };
    const thisYear = new Date().getFullYear();
    const decades = {};
    for (const [y, v] of Object.entries(years)) { if (v.c < 360 || +y >= thisYear) continue; const dd = Math.floor(y / 10) * 10; (decades[dd] = decades[dd] || []).push(v.t / v.c); }
    return { at: Date.now(), from: d.time[0], to: d.time[n - 1], normal, records: N.map((q) => [Math.round(q.rhi), q.rhiY, Math.round(q.rlo), q.rloY]), frost,
      tops: { snow: top(tops.snow, true), rain: top(tops.rain, true), hot: top(tops.hot, true), cold: top(tops.cold, false) },
      decades: Object.entries(decades).filter(([, a]) => a.length >= 5).map(([dd, a]) => [+dd, Math.round(avg(a) * 10) / 10]) };
  }
  let climBusy = null;
  async function climate(p, force) {
    const key = `bd-wx-clim:${p.lat.toFixed(2)},${p.lon.toFixed(2)}`;
    const c = LS.get(key);
    if (!force && c && Date.now() - c.at < 30 * 864e5) return c;
    if (!climBusy) {
      const end = addDays(nyDate(), -7);
      climBusy = getJson(`https://archive-api.open-meteo.com/v1/archive?latitude=${p.lat}&longitude=${p.lon}&${U}&start_date=1940-01-01&end_date=${end}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum`)
        .then((j) => { const s = summarize(j); LS.set(key, s); return s; }).finally(() => { climBusy = null; });
    }
    return c && !force ? c : climBusy;
  }
  // This year (from July 1 of last year, for the snow season) through yesterday.
  async function recent(p) {
    const today = nyDate(), y = +today.slice(0, 4);
    const from = `${y - 1}-07-01`, mid = addDays(today, -8);
    const [a, b] = await Promise.all([
      getJson(`https://archive-api.open-meteo.com/v1/archive?latitude=${p.lat}&longitude=${p.lon}&${U}&start_date=${from}&end_date=${mid}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum`),
      getJson(`https://historical-forecast-api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&${U}&start_date=${addDays(mid, 1)}&end_date=${addDays(today, -1)}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum`),
    ]);
    const rows = [];
    for (const j of [a, b]) j.daily.time.forEach((t, i) => { if (j.daily.temperature_2m_max[i] !== null) rows.push({ t, hi: j.daily.temperature_2m_max[i], lo: j.daily.temperature_2m_min[i], rain: j.daily.precipitation_sum[i] || 0, snow: j.daily.snowfall_sum[i] || 0 }); });
    return rows;
  }
  const STATES = { AL: '01', AK: '02', AZ: '04', AR: '05', CA: '06', CO: '08', CT: '09', DE: '10', DC: '11', FL: '12', GA: '13', HI: '15', ID: '16', IL: '17', IN: '18', IA: '19', KS: '20', KY: '21', LA: '22', ME: '23', MD: '24', MA: '25', MI: '26', MN: '27', MS: '28', MO: '29', MT: '30', NE: '31', NV: '32', NH: '33', NJ: '34', NM: '35', NY: '36', NC: '37', ND: '38', OH: '39', OK: '40', OR: '41', PA: '42', RI: '44', SC: '45', SD: '46', TN: '47', TX: '48', UT: '49', VT: '50', VA: '51', WA: '53', WV: '54', WI: '55', WY: '56' };
  async function drought(county) {
    const m = /\/([A-Z]{2})C(\d{3})$/.exec(county || '');
    if (!m || !STATES[m[1]]) return null;
    const a = await getJson(`/api/weather/drought?fips=${STATES[m[1]]}${m[2]}`);
    return Array.isArray(a) && a.length ? a.sort((x, y) => (x.mapDate < y.mapDate ? 1 : -1))[0] : null;
  }

  const fmtDate = (iso, opts = { month: 'short', day: 'numeric', year: 'numeric' }) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
  function historyHtml(c, d) {
    const H = W(), cl = c.clim;
    if (!cl) {
      return `<section class="wxd-card" aria-label="History"><h2 class="sc label">History &amp; Trends</h2>
        <p class="muted">${c.climErr ? 'Couldn’t load the history. Pull down to try again.' : 'Gathering 85 years of weather for this spot. This takes about 30 seconds the first time; after that it’s kept on the phone for a month.'}</p>
        ${c.climErr ? '' : '<div class="skeleton"><div style="height:160px"></div></div>'}</section>${datesHtml(c)}`;
    }
    const today = nyDate(), k = doy(today), fx = H.frame(d.fc);
    const nh = cl.normal.hi[k], nl = cl.normal.lo[k], rec = cl.records[k];
    const fh = fx.d.temperature_2m_max[fx.today], fl = fx.d.temperature_2m_min[fx.today];
    const diff = (x, n) => { const v = Math.round(x - n); return v === 0 ? 'right at normal' : `${Math.abs(v)}° ${v > 0 ? 'above' : 'below'} normal`; };
    const rows = [];
    const add = (a, b) => rows.push(`<tr><th scope="row">${a}</th><td>${b}</td></tr>`);
    add('Today vs normal', `Forecast ${H.deg(fh)} / ${H.deg(fl)}; normal ${r0(nh)}° / ${r0(nl)}° (${diff(fh, nh)})`);
    add('Records for today', `High ${rec[0]}° in ${rec[1]} · low ${rec[2]}° in ${rec[3]}`);
    const R = c.recent || [];
    if (R.length) {
      const ly = R.find((r) => r.t === `${+today.slice(0, 4) - 1}${today.slice(4)}`);
      if (ly) add('This date last year', `${r0(ly.hi)}° / ${r0(ly.lo)}°${ly.snow >= 0.1 ? `, ${inch(ly.snow)}″ snow` : ly.rain >= 0.01 ? `, ${inch(ly.rain)}″ rain` : ', dry'}`);
      const ym = today.slice(0, 7), y = today.slice(0, 4);
      const sum = (f, pred) => R.filter(pred).reduce((s, r) => s + r[f], 0);
      const normSum = (f, a, b) => { let s = 0; for (let q = a; q <= b; q++) s += cl.normal[f][q]; return s; };
      const mtd = sum('rain', (r) => r.t.startsWith(ym)), mtdN = normSum('rain', doy(`${ym}-01`), k - 1);
      add('Rain this month', `${inch(mtd)}″ vs ${inch(mtdN)}″ normal to date (${mtdN ? Math.round((mtd / mtdN) * 100) : 0}%)`);
      const ytd = sum('rain', (r) => r.t.startsWith(y)), ytdN = normSum('rain', 0, k - 1);
      add('Rain this year', `${inch(ytd)}″ vs ${inch(ytdN)}″ normal to date (${ytdN ? Math.round((ytd / ytdN) * 100) : 0}%)`);
      const seasonStart = +today.slice(5, 7) >= 7 ? `${y}-07-01` : `${+y - 1}-07-01`;
      const sn = sum('snow', (r) => r.t >= seasonStart), snN = (() => { let s = 0; for (let q = doy(seasonStart); q !== k; q = (q + 1) % 366) s += cl.normal.snow[q]; return s; })();
      add('Snow this season', `${inch(sn)}″ since July 1 vs ${inch(snN)}″ normal to date`);
      const yr = R.filter((r) => r.t.startsWith(y));
      if (yr.length) {
        const hot = yr.reduce((a, b) => (b.hi > a.hi ? b : a)), cold = yr.reduce((a, b) => (b.lo < a.lo ? b : a));
        add('Hottest and coldest this year', `${r0(hot.hi)}° on ${fmtDate(hot.t, { month: 'short', day: 'numeric' })} · ${r0(cold.lo)}° on ${fmtDate(cold.t, { month: 'short', day: 'numeric' })}`);
      }
      let dry = 0; for (let i = R.length - 1; i >= 0 && R[i].rain < 0.01; i--) dry++;
      let longest = 0, run = 0; for (const r of yr) { run = r.rain < 0.01 ? run + 1 : 0; longest = Math.max(longest, run); }
      add('Dry days in a row', `${dry === 0 ? 'Rain yesterday' : `${dry} day${dry > 1 ? 's' : ''} without measurable rain`} · longest this year ${longest}`);
      const lastFrost = yr.filter((r) => r.lo <= 32 && doy(r.t) < 182).pop(), firstFrost = yr.find((r) => r.lo <= 32 && doy(r.t) >= 182);
      add('Frost (32°)', `Average last in spring ${doyLabel(cl.frost.last)}, first in fall ${doyLabel(cl.frost.first)}. This year: last ${lastFrost ? fmtDate(lastFrost.t, { month: 'short', day: 'numeric' }) : '—'}, first ${firstFrost ? fmtDate(firstFrost.t, { month: 'short', day: 'numeric' }) : 'not yet'}`);
    }
    if (c.drought) {
      const g = c.drought, worst = ['d4', 'd3', 'd2', 'd1', 'd0'].find((x) => g[x] >= 1);
      const NAMES = { d0: 'abnormally dry', d1: 'in moderate drought', d2: 'in severe drought', d3: 'in extreme drought', d4: 'in exceptional drought' };
      add('Drought', worst ? `${Math.round(g[worst])}% of ${esc(g.county)} ${NAMES[worst]}${worst !== 'd0' && g.d0 > g[worst] ? ` (${Math.round(g.d0)}% at least abnormally dry)` : ''} · US Drought Monitor, ${fmtDate(g.mapDate.slice(0, 10), { month: 'short', day: 'numeric' })}` : `None in ${esc(g.county)} · US Drought Monitor`);
    }
    const ev = (list, f) => list.map(([v, t]) => `<li>${f(v)} — ${fmtDate(t)}</li>`).join('');
    return `<section class="wxd-card" aria-label="History"><h2 class="sc label">History &amp; Trends</h2>
      <table class="wxd-table cond wxv-hist"><tbody>${rows.join('')}</tbody></table>
    </section>
    <section class="wxd-card" aria-label="Biggest days"><h2 class="sc label">Biggest Days Here Since ${cl.from.slice(0, 4)}</h2>
      <div class="wxv-tops">
        <div><h3>Snow</h3><ol>${ev(cl.tops.snow, (v) => `${inch(v)}″`)}</ol></div>
        <div><h3>Rain</h3><ol>${ev(cl.tops.rain, (v) => `${inch(v)}″`)}</ol></div>
        <div><h3>Hottest</h3><ol>${ev(cl.tops.hot, (v) => `${r0(v)}°`)}</ol></div>
        <div><h3>Coldest</h3><ol>${ev(cl.tops.cold, (v) => `${r0(v)}°`)}</ol></div>
      </div>
      <p class="wxd-src">One-day totals from the ERA5 reanalysis (a 9–25 km grid). It smooths extremes, so big storms read lower than local reports, especially snow.</p>
    </section>
    ${trendHtml(cl)}${datesHtml(c)}
    <p class="wxd-src">History: ERA5 reanalysis via Open-Meteo (${cl.from.slice(0, 4)}–${cl.to.slice(0, 4)}); normals are 1991–2020. Recent days: Open-Meteo analysis.</p>`;
  }
  // Average temperature by decade: one series, so one color and no legend; the first and last bars are labeled.
  function trendHtml(cl) {
    const D = cl.decades;
    if (D.length < 4) return '';
    const w = 340, h = 150, pad = 26, bw = (w - pad) / D.length;
    const lo = Math.floor(Math.min(...D.map((x) => x[1])) - 1), hi = Math.ceil(Math.max(...D.map((x) => x[1])) + 0.5);
    const y = (v) => h - 20 - ((v - lo) / (hi - lo)) * (h - 40);
    const early = D.filter((x) => x[0] >= 1950 && x[0] < 1980), late = D.slice(-2);
    const ch = early.length && late.length ? (late.reduce((s, x) => s + x[1], 0) / late.length) - (early.reduce((s, x) => s + x[1], 0) / early.length) : null;
    const bars = D.map(([dd, v], i) => {
      const x = pad + i * bw + 3, yy = y(v);
      const lab = i === 0 || i === D.length - 1 ? `<text x="${x + (bw - 6) / 2}" y="${yy - 5}" text-anchor="middle" class="wxv-val">${v.toFixed(1)}°</text>` : '';
      return `<g><title>${dd}s: average ${v.toFixed(1)}°</title><rect x="${x}" y="${yy}" width="${bw - 6}" height="${h - 20 - yy}" rx="3" class="wxv-bar"/>${lab}
        <text x="${x + (bw - 6) / 2}" y="${h - 6}" text-anchor="middle" class="wxv-ax">${String(dd).slice(2)}s</text></g>`;
    }).join('');
    return `<section class="wxd-card" aria-label="Long-term trend"><h2 class="sc label">Long-Term Trend</h2>
      ${ch !== null ? `<p>Years here average <b>${Math.abs(ch).toFixed(1)}° ${ch >= 0 ? 'warmer' : 'cooler'}</b> in the last two decades than in 1950–1979.</p>` : ''}
      <svg class="wxv-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Average yearly temperature by decade">
        <line x1="${pad}" x2="${w}" y1="${h - 20}" y2="${h - 20}" class="wxv-base"/>${bars}
        <text x="0" y="${y(hi) + 4}" class="wxv-ax">${hi}°</text><text x="0" y="${y(lo) + 4}" class="wxv-ax">${lo}°</text></svg>
      <details class="wxs-hours"><summary>As a table</summary><table class="wxd-table"><tbody>${D.map(([dd, v]) => `<tr><th scope="row">${dd}s</th><td>${v.toFixed(1)}°</td></tr>`).join('')}</tbody></table></details>
    </section>`;
  }
  // Look up a date, and the dates you've saved.
  async function dayWeather(p, iso, onWait) {
    const key = `bd-wx-day:${p.lat.toFixed(2)},${p.lon.toFixed(2)}:${iso}`;
    const c = LS.get(key);
    if (c) return c;
    const recentDay = iso > addDays(nyDate(), -8);
    const base = recentDay ? 'https://historical-forecast-api.open-meteo.com/v1/forecast' : 'https://archive-api.open-meteo.com/v1/archive';
    const j = await getJsonPatient(`${base}?latitude=${p.lat}&longitude=${p.lon}&${U}&start_date=${iso}&end_date=${iso}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,wind_gusts_10m_max`);
    const v = { code: j.daily.weather_code[0], hi: j.daily.temperature_2m_max[0], lo: j.daily.temperature_2m_min[0], rain: j.daily.precipitation_sum[0], snow: j.daily.snowfall_sum[0], gust: j.daily.wind_gusts_10m_max[0] };
    if (!recentDay && v.hi !== null) LS.set(key, v);
    return v;
  }
  const dayLine = (v) => (v && v.hi !== null ? `${W().glyph(v.code)} ${r0(v.hi)}° / ${r0(v.lo)}° · ${esc(W().describe(v.code).toLowerCase())}${v.snow >= 0.1 ? ` · ${inch(v.snow)}″ snow` : v.rain >= 0.01 ? ` · ${inch(v.rain)}″ rain` : ''} · gusts ${r0(v.gust)} mph` : '<span class="muted">No data</span>');
  function datesHtml(c) {
    const saved = M().cachedPrefs().dates;
    const max = addDays(nyDate(), -1);
    return `<section class="wxd-card" aria-label="Look up a date"><h2 class="sc label">Look Up a Date</h2>
      <form class="wxt-leave" data-wxv-look><input type="date" name="d" min="1940-01-01" max="${max}" value="${esc(c.lookDate || '')}" required><button class="btn" type="submit">Look up</button></form>
      <div id="wxv-look">${c.look ? `<p>${fmtDate(c.lookDate, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}: ${dayLine(c.look)}</p>
        <form class="wxt-leave" data-wxv-save><input name="label" maxlength="40" placeholder="Name this date (e.g. Anniversary)" required><button class="btn" type="submit">Save</button></form>` : ''}</div>
      ${saved.length ? `<table class="wxd-table cond wxv-dates"><tbody>${saved.map((s) => `<tr><th scope="row">${esc(s.label)}<div class="wxa-why">${fmtDate(s.date)}</div></th>
        <td>${c.dates && c.dates[s.date] ? dayLine(c.dates[s.date]) : '<span class="muted">…</span>'}<div><button type="button" class="linkish" data-wxv-del="${esc(s.date)}">Remove</button></div></td></tr>`).join('')}</tbody></table>` : ''}
      <p class="muted">Saved dates are kept in your Barnaba Daily account.</p>
    </section>`;
  }

  // ======================================================================== the page
  let sec = 'models';
  const state = { key: null };
  function shell() {
    return `<div class="seg wxv-sec" role="tablist" aria-label="Advanced">${[['models', 'Models'], ['accuracy', 'Accuracy'], ['history', 'History']].map(([k, n]) =>
      `<button type="button" role="tab" data-wxv-sec="${k}" aria-selected="${sec === k}">${n}</button>`).join('')}</div><div id="wxv"><div class="skeleton"><div style="height:120px"></div><div style="height:260px"></div></div></div>`;
  }
  let lastD = null;
  function paint() {
    const el = document.getElementById('wxv');
    if (!el || !lastD) return;
    const c = state;
    try {
      el.innerHTML = sec === 'models' ? (c.days ? modelsHtml(c) : c.err ? `<p class="muted">Couldn’t reach the models (${esc(c.err)}). Pull down to try again.</p>` : el.innerHTML)
        : sec === 'accuracy' ? (c.prevDone ? accuracyHtml(c) : '<div class="skeleton"><div style="height:260px"></div></div>')
          : historyHtml(c, lastD);
    } catch (e) { el.innerHTML = `<p class="muted">Something went wrong (${esc(e.message)}).</p>`; }
  }
  async function fill(d, force) {
    lastD = d;
    const p = d.place, key = `${p.lat},${p.lon}`;
    if (force || state.key !== key || Date.now() - (state.at || 0) > 60 * 60000) {
      Object.keys(state).forEach((k) => delete state[k]);
      Object.assign(state, { key, at: Date.now() });
      modelDaily(p).then((r) => {
        Object.assign(state, r);
        return nwsDaily(p, r.days).then((n) => { state.nws = n; state.county = n.county; }).catch(() => {});
      }).catch((e) => { state.err = e.message; }).finally(paint);
      prevRuns(p).then((pr) => { state.prev = pr; const y = addDays(nyDate(), -1); return actuals(p, addDays(y, -29), y).then((a) => { state.act = a; }); })
        .catch(() => {}).finally(() => { state.prevDone = true; paint(); });
    }
    paint();
    if (sec === 'history') loadHistory(p, force);
  }
  async function loadHistory(p, force) {
    if (state.histLoading || (state.clim && !force)) { paint(); return; }
    state.histLoading = true;
    const saved = M().cachedPrefs().dates;
    const tasks = [
      climate(p, force).then((c) => { state.clim = c; }).catch(() => { state.climErr = true; }),
      recent(p).then((r) => { state.recent = r; }).catch(() => {}),
      (async () => { if (!state.county) { try { const pt = await getJson(`https://api.weather.gov/points/${p.lat.toFixed(4)},${p.lon.toFixed(4)}`, { headers: { Accept: 'application/geo+json' } }); state.county = pt.properties.county; } catch { /* none */ } } state.drought = await drought(state.county).catch(() => null); })(),
    ];
    // Saved dates after the history (one at a time, so the archive isn't asked too much at once).
    tasks.push(tasks[0].then(async () => {
      state.dates = state.dates || {};
      for (const s of saved) { try { state.dates[s.date] = await dayWeather(p, s.date); } catch { state.dates[s.date] = null; } paint(); }
    }));
    tasks.forEach((t) => t.then(paint));
    await Promise.all(tasks);
    state.histLoading = false;
    paint();
  }

  // ======================================================================== taps
  document.addEventListener('click', async (e) => {
    const s = e.target.closest('[data-wxv-sec]');
    if (s) {
      sec = s.dataset.wxvSec;
      document.querySelectorAll('[data-wxv-sec]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.wxvSec === sec)));
      paint();
      if (sec === 'history' && lastD) loadHistory(lastD.place);
      return;
    }
    const dd = e.target.closest('[data-wxv-day]');
    if (dd) { modelDay = Number(dd.dataset.wxvDay) || 0; paint(); return; }
    const del = e.target.closest('[data-wxv-del]');
    if (del) {
      const p = M().cachedPrefs();
      try { await M().savePrefs({ dates: p.dates.filter((x) => x.date !== del.dataset.wxvDel) }); window.BDApp.toast('Removed'); paint(); } catch { window.BDApp.toast('Couldn’t save. Try again when online.'); }
    }
  });
  document.addEventListener('submit', async (e) => {
    const look = e.target.closest('[data-wxv-look]');
    if (look) {
      e.preventDefault();
      const iso = look.d.value;
      if (!/^\d{4}-\d\d-\d\d$/.test(iso) || !lastD) return;
      state.lookDate = iso; state.look = null;
      const box = document.getElementById('wxv-look'); if (box) box.innerHTML = '<p class="muted">Looking…</p>';
      try { state.look = await dayWeather(lastD.place, iso, () => { const b = document.getElementById('wxv-look'); if (b) b.innerHTML = '<p class="muted">The weather archive is busy; trying again in a few seconds…</p>'; }); } catch { if (box) box.innerHTML = '<p class="muted">Couldn’t look that up right now.</p>'; return; }
      paint();
      return;
    }
    const sv = e.target.closest('[data-wxv-save]');
    if (sv) {
      e.preventDefault();
      const label = String(new FormData(sv).get('label') || '').trim();
      if (!label || !state.lookDate) return;
      const p = M().cachedPrefs();
      if (p.dates.length >= 12) { window.BDApp.toast('Twelve dates at most. Remove one first.'); return; }
      try {
        await M().savePrefs({ dates: [...p.dates.filter((x) => x.date !== state.lookDate), { label, date: state.lookDate }] });
        state.dates = { ...(state.dates || {}), [state.lookDate]: state.look };
        window.BDApp.toast('Saved'); paint();
      } catch { window.BDApp.toast('Couldn’t save. Try again when online.'); }
    }
  });

  window.BDWxAdv = { shell, fill, _test: { summarize, agreement, doy } };
})();

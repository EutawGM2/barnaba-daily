// Barnaba Daily: the Weather tab (Overview and Forecast). Plain JavaScript, no build step.
// The phone asks Open-Meteo directly (free, no key, works from a browser), so the Worker spends no time on it:
// the forecast (with yesterday, 15-minute rain and 16 days hourly), air quality, and the GFS ensemble
// (31 runs, 35 days) for the 30-day outlook. The moon is worked out here from its orbit.
(() => {
  'use strict';

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const UNITS = 'temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FNew_York';
  const FRESH = 10 * 60 * 1000; // ask again after 10 minutes
  const SUBS = [['overview', 'Overview'], ['forecast', 'Forecast'], ['radar', 'Radar'], ['activities', 'Activities'], ['travel', 'Travel'], ['marine', 'Marine'], ['advanced', 'Advanced']];

  // ---------- fetching ----------
  function urls(p) {
    const L = `latitude=${p.lat}&longitude=${p.lon}&${UNITS}`;
    return {
      fc: `https://api.open-meteo.com/v1/forecast?${L}&past_days=1&forecast_days=16&forecast_minutely_15=8`
        + '&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,pressure_msl,'
        + 'wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility,dew_point_2m,uv_index'
        + '&minutely_15=precipitation,rain,snowfall,precipitation_probability,weather_code'
        + '&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,rain,snowfall,weather_code,cloud_cover,'
        + 'wind_speed_10m,wind_direction_10m,wind_gusts_10m,relative_humidity_2m,dew_point_2m,uv_index,visibility,pressure_msl,is_day,soil_temperature_6cm'
        + '&daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,sunrise,sunset,'
        + 'daylight_duration,uv_index_max,precipitation_sum,snowfall_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,'
        + 'wind_direction_10m_dominant',
      aq: `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${p.lat}&longitude=${p.lon}&timezone=America%2FNew_York&forecast_days=5`
        + '&current=us_aqi,us_aqi_pm2_5,us_aqi_pm10,us_aqi_ozone,us_aqi_nitrogen_dioxide&hourly=us_aqi',
      ens: `https://ensemble-api.open-meteo.com/v1/ensemble?${L}&models=gfs05&forecast_days=35`
        + '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum',
    };
  }

  const getJson = (u) => fetch(u).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));

  async function place() {
    try {
      const { place: p } = await (await fetch('/api/weather/place', { cache: 'no-store' })).json();
      if (p && p.lat !== undefined) { localStorage.setItem('bd-wx-place', JSON.stringify(p)); return p; }
    } catch { /* offline */ }
    try { return JSON.parse(localStorage.getItem('bd-wx-place')) || null; } catch { return null; }
  }

  // Returns { place, fc, aq, ens, at } from the phone's copy when fresh, otherwise from Open-Meteo.
  let mem = null;
  async function load(force) {
    const p = await place();
    if (!p) throw new Error('no place');
    const key = `${p.lat},${p.lon}`;
    if (!mem) { try { mem = JSON.parse(localStorage.getItem('bd-wx-data')); } catch { mem = null; } }
    if (!force && mem && mem.key === key && Date.now() - mem.at < FRESH) return mem;
    const u = urls(p);
    const [fc, aq, ens] = await Promise.allSettled([getJson(u.fc), getJson(u.aq), getJson(u.ens)]);
    if (fc.status !== 'fulfilled') {
      if (mem && mem.key === key) return { ...mem, stale: true };
      throw fc.reason;
    }
    mem = { key, place: p, at: Date.now(), fc: fc.value,
      aq: aq.status === 'fulfilled' ? aq.value : (mem && mem.key === key ? mem.aq : null),
      ens: ens.status === 'fulfilled' ? ens.value : (mem && mem.key === key ? mem.ens : null) };
    try { localStorage.setItem('bd-wx-data', JSON.stringify(mem)); } catch { /* full */ }
    return mem;
  }

  // ---------- words and numbers ----------
  function describe(code) {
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
  function kind(code, day = true) {
    if (code === 0 || code === 1) return day ? 'sun' : 'moon';
    if (code === 2) return day ? 'partly' : 'cloud';
    if (code === 3) return 'cloud';
    if (code === 45 || code === 48) return 'fog';
    if (code >= 71 && code <= 77 || code === 85 || code === 86) return 'snow';
    if (code >= 95) return 'storm';
    if (code >= 51) return 'rain';
    return 'cloud';
  }
  const CHAR = { sun: '☀', moon: '☾', partly: '⛅', cloud: '☁', fog: '☁', rain: '☂', snow: '❄', storm: '⚡' };
  const glyph = (code, day = true) => { const k = kind(code, day); return `<span class="g g-${k}">${CHAR[k]}︎</span>`; };
  const tclass = (t) => (t === null || t === undefined ? '' : t <= 32 ? 't-freeze' : t < 50 ? 't-cold' : t < 70 ? 't-mild' : t < 85 ? 't-warm' : 't-hot');
  const r0 = (x) => (typeof x === 'number' ? Math.round(x) : null);
  const deg = (t) => (t === null || t === undefined ? '–' : `<span class="${tclass(r0(t))}">${r0(t)}°</span>`);
  const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const compass = (d) => (typeof d === 'number' ? COMPASS[Math.round(d / 22.5) % 16] : '');
  const inch = (x) => (x >= 0.995 ? x.toFixed(1) : x >= 0.01 ? x.toFixed(2).replace(/^0/, '') : x > 0 ? 'trace' : '0').replace(/^\.(\d+)$/, '0.$1');
  const inches = (x) => { const s = inch(x || 0); return s === 'trace' ? 'a trace' : `${s}″`; };

  // "2026-12-14T16:00" → "4 p.m." (AP style, as in a newspaper)
  function clock(iso, short) {
    const h = Number(String(iso).slice(11, 13)), m = String(iso).slice(14, 16);
    if (h === 0 && m === '00') return 'midnight';
    if (h === 12 && m === '00') return 'noon';
    const hh = h % 12 || 12;
    return `${hh}${m !== '00' ? `:${m}` : ''}${short ? (h < 12 ? 'a' : 'p') : (h < 12 ? ' a.m.' : ' p.m.')}`;
  }
  const hourTag = (iso) => { const h = Number(String(iso).slice(11, 13)); return h === 0 ? '12a' : h === 12 ? '12p' : h < 12 ? `${h}a` : `${h - 12}p`; };
  const dayName = (date, long) => new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: long ? 'long' : 'short' });
  const monthDay = (date) => new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  function span(sec) {
    const s = Math.round(Math.abs(sec)), m = Math.floor(s / 60);
    return m ? `${m} min ${s % 60} s` : `${s} s`;
  }
  const hm = (sec) => `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min`;

  function aqiWord(a) {
    return a <= 50 ? 'Good' : a <= 100 ? 'Moderate' : a <= 150 ? 'Unhealthy for sensitive groups' : a <= 200 ? 'Unhealthy' : a <= 300 ? 'Very unhealthy' : 'Hazardous';
  }
  const aqiLevel = (a) => (a <= 50 ? 'good' : a <= 100 ? 'warn' : a <= 200 ? 'serious' : 'critical');
  function dewWord(d) {
    return d < 55 ? 'comfortable' : d < 60 ? 'a little humid' : d < 65 ? 'humid' : d < 70 ? 'muggy' : 'oppressive';
  }
  function uvWord(u) {
    return u < 3 ? 'low' : u < 6 ? 'moderate' : u < 8 ? 'high' : u < 11 ? 'very high' : 'extreme';
  }
  function rateWord(inPerHr) {
    return inPerHr <= 0 ? 'none' : inPerHr < 0.1 ? 'light' : inPerHr < 0.3 ? 'moderate' : 'heavy';
  }

  // ---------- the moon ----------
  // Low-precision orbit (good to a few minutes for rise and set), after the standard almanac formulas.
  const RAD = Math.PI / 180, OBL = RAD * 23.4397;
  const toDays = (ms) => ms / 86400000 - 0.5 + 2440588 - 2451545;
  function moonAlt(ms, lat, lon) {
    const d = toDays(ms);
    const L = RAD * (218.316 + 13.176396 * d), M = RAD * (134.963 + 13.064993 * d), F = RAD * (93.272 + 13.229350 * d);
    const l = L + RAD * 6.289 * Math.sin(M), b = RAD * 5.128 * Math.sin(F);
    const ra = Math.atan2(Math.sin(l) * Math.cos(OBL) - Math.tan(b) * Math.sin(OBL), Math.cos(l));
    const dec = Math.asin(Math.sin(b) * Math.cos(OBL) + Math.cos(b) * Math.sin(OBL) * Math.sin(l));
    const H = RAD * (280.16 + 360.9856235 * d) - RAD * -lon - ra;
    const phi = RAD * lat;
    return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  }
  function moon(dateStr, offsetSec, lat, lon) {
    const [y, mo, da] = dateStr.split('-').map(Number);
    const start = Date.UTC(y, mo - 1, da) - offsetSec * 1000;
    const synodic = 29.530588853;
    const age = (((toDays(start + 12 * 3600000) + 2451545 - 2451550.1) % synodic) + synodic) % synodic;
    const lit = Math.round(((1 - Math.cos((2 * Math.PI * age) / synodic)) / 2) * 100);
    const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
    const phase = names[Math.floor(((age / synodic) * 8) + 0.5) % 8];
    const h0 = 0.133 * RAD;
    let rise = null, set = null, prev = moonAlt(start, lat, lon) - h0;
    for (let m = 10; m <= 1440; m += 10) {
      const now = moonAlt(start + m * 60000, lat, lon) - h0;
      if (prev < 0 && now >= 0 && rise === null) rise = m - (10 * now) / (now - prev);
      if (prev >= 0 && now < 0 && set === null) set = m - (10 * now) / (now - prev);
      prev = now;
    }
    const at = (min) => {
      if (min === null) return null;
      const t = Math.round(min);
      return `${dateStr}T${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    };
    return { phase, lit, age, rise: at(rise), set: at(set) };
  }

  // ---------- reading the forecast ----------
  // Indexes into the hourly and daily lists for "now", today and yesterday.
  function frame(fc) {
    const h = fc.hourly, d = fc.daily;
    const nowIso = fc.current.time;
    let now = h.time.indexOf(`${nowIso.slice(0, 13)}:00`);
    if (now < 0) now = 0;
    const today = Math.max(0, d.time.indexOf(nowIso.slice(0, 10)));
    const dayHours = (di) => h.time.map((t, i) => (t.startsWith(d.time[di]) ? i : -1)).filter((i) => i >= 0);
    return { h, d, now, today, nowIso, dayHours };
  }

  // A score from 0 to 100 for being outside in a given hour: dry, comfortable, not too windy, not scorching.
  function outdoorScore(h, i) {
    let s = 100;
    const pop = h.precipitation_probability[i] ?? 0, p = h.precipitation[i] ?? 0, f = h.apparent_temperature[i];
    s -= pop * 0.6;
    if (p >= 0.01) s -= 35;
    if (f < 60) s -= Math.min(55, (60 - f) * 1.6); else if (f > 80) s -= Math.min(55, (f - 80) * 2.5);
    const w = Math.max(h.wind_speed_10m[i] ?? 0, (h.wind_gusts_10m[i] ?? 0) * 0.6);
    if (w > 15) s -= (w - 15) * 2;
    if ((h.uv_index[i] ?? 0) >= 8) s -= 8;
    if ([45, 48].includes(h.weather_code[i])) s -= 10;
    if (h.weather_code[i] >= 95) s -= 50;
    return Math.max(0, Math.round(s));
  }

  // The best stretch of daylight hours for being outside, on day di, from hour index `from` on.
  function bestWindow(fx, di, from) {
    const { h, d } = fx;
    const rise = d.sunrise[di], set = d.sunset[di];
    const hrs = fx.dayHours(di).filter((i) => i >= from && h.time[i] >= rise.slice(0, 13) && h.time[i] < set);
    if (hrs.length < 1) return null;
    const sc = hrs.map((i) => outdoorScore(h, i));
    const best = Math.max(...sc);
    const bar = Math.max(45, best - 12);
    let bi = sc.indexOf(best), a = bi, b = bi;
    while (a > 0 && sc[a - 1] >= bar) a--;
    while (b < sc.length - 1 && sc[b + 1] >= bar) b++;
    return { start: h.time[hrs[a]], end: h.time[hrs[b]], score: best, hours: b - a + 1 };
  }

  function hourAfter(iso) {
    const h = Number(iso.slice(11, 13)) + 1;
    return h >= 24 ? `${iso.slice(0, 11)}23:59` : `${iso.slice(0, 11)}${String(h).padStart(2, '0')}:00`;
  }

  // The plain-words outlook, like "8° warmer than yesterday, with considerably less wind. Rain expected after 4 p.m."
  function outlook(fx, cur) {
    const { h, d, now, today } = fx;
    const evening = Number(fx.nowIso.slice(11, 13)) >= 17 && d.time[today + 1];
    const di = evening ? today + 1 : today, base = di - 1;
    const parts = [];
    const lead = evening ? 'Tomorrow: ' : '';
    const than = evening ? 'today' : 'yesterday';
    const dt = r0(d.temperature_2m_max[di]) - r0(d.temperature_2m_max[base]);
    let first = Math.abs(dt) < 2 ? `about as warm as ${than}` : `${Math.abs(dt)}° ${dt > 0 ? 'warmer' : 'cooler'} than ${than}`;
    const w1 = Math.max(d.wind_speed_10m_max[di], d.wind_gusts_10m_max[di] * 0.5), w0 = Math.max(d.wind_speed_10m_max[base], d.wind_gusts_10m_max[base] * 0.5);
    const ratio = w0 ? w1 / w0 : 1;
    const wind = ratio < 0.7 ? 'considerably less wind' : ratio < 0.87 ? 'a little less wind' : ratio > 1.5 ? 'much more wind' : ratio > 1.15 ? 'a bit more wind' : '';
    if (wind) first += `, with ${wind}`;
    parts.push(lead + first[0].toUpperCase() + first.slice(1) + '.');

    // Rain or snow timing for the rest of the day in question.
    const hrs = fx.dayHours(di).filter((i) => i >= (evening ? 0 : now));
    const wet = (i) => (h.precipitation_probability[i] ?? 0) >= 50 && (h.precipitation[i] ?? 0) >= 0.01;
    const snowy = (i) => (h.snowfall[i] ?? 0) > 0;
    const word = (i) => (snowy(i) ? 'Snow' : 'Rain');
    const nowWet = !evening && ((cur.precipitation ?? 0) > 0 || (cur.weather_code >= 51 && cur.weather_code < 95 && cur.weather_code !== 0)) && wet(now);
    if (nowWet) {
      const stop = hrs.find((i) => i > now && !wet(i));
      parts.push(stop ? `${word(now)} ending around ${clock(h.time[stop])}.` : `${word(now)} lasting into the night.`);
    } else {
      const start = hrs.find(wet);
      if (start !== undefined) parts.push(`${word(start)} expected ${start <= now + 1 && !evening ? 'soon' : `after ${clock(h.time[start])}`}.`);
      else parts.push(evening ? 'Staying dry.' : 'Staying dry the rest of the day.');
    }
    const win = bestWindow(fx, di, evening ? 0 : now);
    if (win) {
      if (win.score < 40) parts.push(`No great time to be outside${evening ? ' tomorrow' : ''}; the least-bad hour is around ${clock(win.start)}.`);
      else if (win.hours === 1) parts.push(`Your best outdoor hour is around ${clock(win.start)}.`);
      else parts.push(`Your best outdoor window is between ${clock(win.start)} and ${clock(hourAfter(win.end))}.`);
    }
    return parts.join(' ').replace(/\.\./g, '.'); // "after 6 p.m.." → "after 6 p.m."
  }

  // ---------- Overview ----------
  function overview(data) {
    const fc = data.fc, c = fc.current, fx = frame(fc), { h, d, now, today } = fx;
    const yest = today - 1;
    const todayHrs = fx.dayHours(today);
    const argBy = (list, better) => list.reduce((a, i) => (better(h.temperature_2m[i], h.temperature_2m[a]) ? i : a), list[0]);
    const hiI = argBy(todayHrs, (x, y) => x > y), loI = argBy(todayHrs, (x, y) => x < y);
    const soFar = todayHrs.filter((i) => i <= now).reduce((s, i) => s + (h.precipitation[i] || 0), 0);
    const rate = (c.precipitation || 0) * 4;
    const pastP = h.pressure_msl[Math.max(0, now - 3)], pNow = c.pressure_msl ?? h.pressure_msl[now];
    const trend = pNow - pastP > 1 ? 'rising' : pNow - pastP < -1 ? 'falling' : 'steady';
    const vis = (c.visibility ?? h.visibility[now]) / 1609.34;
    const fog = [45, 48].includes(c.weather_code) || vis < 0.6;
    const uvPeakI = todayHrs.reduce((a, i) => ((h.uv_index[i] ?? 0) > (h.uv_index[a] ?? 0) ? i : a), todayHrs[0]);
    const dl = d.daylight_duration[today] - (d.daylight_duration[yest] ?? d.daylight_duration[today]);
    const mn = moon(d.time[today], fc.utc_offset_seconds || 0, fc.latitude, fc.longitude);
    const aq = data.aq && data.aq.current;
    let aqRow = '<td colspan="2" class="muted">Not available right now</td>';
    if (aq && typeof aq.us_aqi === 'number') {
      const parts = [['PM2.5 (fine particles)', aq.us_aqi_pm2_5], ['Ozone', aq.us_aqi_ozone], ['PM10 (dust)', aq.us_aqi_pm10], ['Nitrogen dioxide', aq.us_aqi_nitrogen_dioxide]]
        .filter((x) => typeof x[1] === 'number').sort((a, b) => b[1] - a[1]);
      aqRow = `<td><span class="lvl lvl-${aqiLevel(aq.us_aqi)}"><i aria-hidden="true"></i>${esc(aq.us_aqi)} · ${esc(aqiWord(aq.us_aqi))}</span></td>
        <td>${parts[0] ? `Mostly ${esc(parts[0][0])}` : ''}</td>`;
    }
    const pollenRow = (dd) => {
      const pp = window.BDWxAir && window.BDWxAir.today(dd);
      if (!pp) return row('Pollen', '<span class="muted">Not available</span>', '');
      return row('Pollen', `<span class="lvl lvl-${pp.level}"><i aria-hidden="true"></i>${esc(pp.word)}</span>`,
        pp.top ? `Mostly ${esc(window.BDWxAir.KIND[pp.top].toLowerCase())} · estimate` : 'Out of season · estimate');
    };
    const row = (k, v, extra = '') => `<tr><th scope="row">${k}</th><td>${v}</td><td>${extra}</td></tr>`;
    const pop = h.precipitation_probability[now] ?? 0;
    const rows = [
      row('Temperature', `${deg(c.temperature_2m)} <span class="muted">feels like</span> ${deg(c.apparent_temperature)}`, esc(describe(c.weather_code))),
      row('High / low', `${deg(h.temperature_2m[hiI])} / ${deg(h.temperature_2m[loI])}`, `High ${esc(clock(h.time[hiI]))}, low ${esc(clock(h.time[loI]))}`),
      row('Precipitation', `${esc(pop)}% chance this hour`, `${rate > 0 ? `${esc(rateWord(rate))} now (${esc(inch(rate))}″/hr) · ` : ''}${esc(inches(soFar))} so far, ${esc(inches(d.precipitation_sum[today]))} expected today${d.snowfall_sum[today] > 0 ? `, ${esc(inches(d.snowfall_sum[today]))} snow` : ''}`),
      row('Wind', `${esc(r0(c.wind_speed_10m))} mph ${esc(compass(c.wind_direction_10m))}`, `Gusts to ${esc(r0(c.wind_gusts_10m))} mph`),
      row('Humidity', `${esc(c.relative_humidity_2m)}%`, `Dew point ${deg(c.dew_point_2m)} · ${esc(dewWord(c.dew_point_2m))}`),
      row('Visibility', vis >= 9.95 ? '10+ miles' : `${esc(vis.toFixed(vis < 3 ? 1 : 0))} miles`, fog ? '<b>Fog</b>' : 'No fog'),
      row('UV index', `${esc(Math.round(c.uv_index ?? 0))} · ${esc(uvWord(c.uv_index ?? 0))}`, (d.uv_index_max[today] ?? 0) < 0.5 ? 'No sunburn risk today' : `Peak ${esc(Math.round(d.uv_index_max[today]))} around ${esc(clock(h.time[uvPeakI]))}`),
      `<tr><th scope="row">Air quality</th>${aqRow}</tr>`,
      row('Pressure', `${esc(((pNow || 0) * 0.02953).toFixed(2))} inHg`, `${esc(trend)} over 3 hours`),
      row('Cloud cover', `${esc(c.cloud_cover)}%`, ''),
      row('Sun', `Up ${esc(clock(d.sunrise[today]))} · down ${esc(clock(d.sunset[today]))}`,
        `${esc(hm(d.daylight_duration[today]))} of daylight, ${esc(span(dl))} ${dl >= 0 ? 'more' : 'less'} than yesterday`),
      row('Moon', `${esc(mn.phase)} · ${esc(mn.lit)}% lit`, [mn.rise && `Rises ${esc(clock(mn.rise))}`, mn.set && `sets ${esc(clock(mn.set))}`].filter(Boolean).join(', ') || 'Up all day or down all day'),
      pollenRow(data),
    ];

    // Yesterday vs. today
    const cmp = (label, a, b, fmt, unit = '') => {
      const diff = typeof a === 'number' && typeof b === 'number' ? b - a : null;
      const ch = diff === null || Math.abs(diff) < 0.5 && unit !== '″' || Math.abs(diff) < 0.005 ? 'same'
        : `${diff > 0 ? '+' : '−'}${unit === '″' ? Math.abs(diff).toFixed(2) : Math.round(Math.abs(diff))}${unit}`;
      return `<tr><th scope="row">${label}</th><td>${fmt(a)}</td><td>${fmt(b)}</td><td class="chg">${esc(ch)}</td></tr>`;
    };
    const mph = (x) => `${esc(r0(x))} mph`;
    const vs = yest >= 0 ? `<section class="wxd-card" aria-label="Yesterday versus today">
      <h2 class="sc label">Yesterday vs. Today</h2>
      <table class="wxd-table vs"><thead><tr><th></th><th scope="col">Yesterday</th><th scope="col">Today</th><th scope="col">Change</th></tr></thead><tbody>
        ${cmp('High', d.temperature_2m_max[yest], d.temperature_2m_max[today], deg, '°')}
        ${cmp('Low', d.temperature_2m_min[yest], d.temperature_2m_min[today], deg, '°')}
        ${cmp('Feels-like high', d.apparent_temperature_max[yest], d.apparent_temperature_max[today], deg, '°')}
        ${cmp('Rain', d.precipitation_sum[yest], d.precipitation_sum[today], (x) => esc(inches(x)), '″')}
        ${cmp('Top wind', d.wind_speed_10m_max[yest], d.wind_speed_10m_max[today], mph, ' mph')}
        ${cmp('Top gust', d.wind_gusts_10m_max[yest], d.wind_gusts_10m_max[today], mph, ' mph')}
        ${cmp('UV peak', d.uv_index_max[yest], d.uv_index_max[today], (x) => esc(Math.round(x ?? 0)), '')}
      </tbody></table></section>` : '';

    return `<section class="weather wx-${kind(c.weather_code, c.is_day === 1)} wxd-now" aria-label="Right now">
        <div class="wx-now">
          <div class="wx-temp">${glyph(c.weather_code, c.is_day === 1)}<span class="${tclass(r0(c.temperature_2m))}">${esc(r0(c.temperature_2m))}°</span></div>
          <div class="wx-desc"><b>${esc(describe(c.weather_code))}</b>, feels like ${deg(c.apparent_temperature)}<br>
            High ${deg(d.temperature_2m_max[today])} · Low ${deg(d.temperature_2m_min[today])}</div>
        </div>
        <p class="wxd-outlook">${esc(outlook(fx, c))}</p>
      </section>
      <section class="wxd-card" aria-label="Current conditions">
        <h2 class="sc label">Current Conditions</h2>
        <table class="wxd-table cond"><tbody>${rows.join('')}</tbody></table>
      </section>
      ${window.BDWxAir ? window.BDWxAir.shell(data) : ''}
      ${vs}`;
  }

  // ---------- charts ----------
  // Small multiples: one panel per kind of measure, each with its own single scale, sharing one time axis
  // and one crosshair. Touch or drag across any panel to read every value at that hour.
  const SERIES = [
    { key: 'temp', label: 'Temperature', panel: 'temp', slot: 1, get: (h, i) => h.temperature_2m[i], fmt: (v) => `${r0(v)}°` },
    { key: 'feels', label: 'Feels like', panel: 'temp', slot: 2, get: (h, i) => h.apparent_temperature[i], fmt: (v) => `${r0(v)}°` },
    { key: 'dew', label: 'Dew point', panel: 'temp', slot: 3, get: (h, i) => h.dew_point_2m[i], fmt: (v) => `${r0(v)}°` },
    { key: 'pop', label: 'Rain chance', panel: 'pop', slot: 1, bar: true, get: (h, i) => h.precipitation_probability[i], fmt: (v) => `${r0(v)}%` },
    { key: 'rain', label: 'Rainfall', panel: 'amt', slot: 1, bar: true, get: (h, i) => h.rain[i] ?? h.precipitation[i], fmt: (v) => `${inch(v)}″` },
    { key: 'snow', label: 'Snow', panel: 'amt', slot: 2, bar: true, get: (h, i) => h.snowfall[i], fmt: (v) => `${inch(v)}″` },
    { key: 'wind', label: 'Wind', panel: 'wind', slot: 1, get: (h, i) => h.wind_speed_10m[i], fmt: (v) => `${r0(v)} mph` },
    { key: 'gust', label: 'Gusts', panel: 'wind', slot: 2, get: (h, i) => h.wind_gusts_10m[i], fmt: (v) => `${r0(v)} mph` },
    { key: 'hum', label: 'Humidity', panel: 'pct', slot: 1, get: (h, i) => h.relative_humidity_2m[i], fmt: (v) => `${r0(v)}%` },
    { key: 'cloud', label: 'Cloud cover', panel: 'pct', slot: 2, get: (h, i) => h.cloud_cover[i], fmt: (v) => `${r0(v)}%` },
    { key: 'uv', label: 'UV', panel: 'uv', slot: 1, get: (h, i) => h.uv_index[i], fmt: (v) => `${Math.round(v * 10) / 10}` },
  ];
  const PANELS = {
    temp: { name: 'Temperature °F', fit: true },
    pop: { name: 'Chance of rain %', min: 0, max: 100 },
    amt: { name: 'Rain and snow, inches per hour', min: 0, floor: 0.1 },
    wind: { name: 'Wind mph', min: 0, floor: 20 },
    pct: { name: 'Humidity and clouds %', min: 0, max: 100 },
    uv: { name: 'UV index', min: 0, floor: 8 },
  };
  const DEFAULT_ON = ['temp', 'feels', 'pop', 'rain', 'snow', 'wind', 'gust'];
  function seriesOn() {
    try { const s = JSON.parse(localStorage.getItem('bd-wx-series')); if (Array.isArray(s)) return s; } catch { /* default */ }
    return DEFAULT_ON;
  }

  const charts = {}; // id → { n, x(i), rows(i) } for the crosshair
  const W = () => Math.max(300, Math.min(720, (document.getElementById('view') || document.body).clientWidth || 360));
  const PADL = 34, PADR = 8;

  function niceTicks(lo, hi) {
    const span = hi - lo || 1;
    const step = [1, 2, 2.5, 5, 10, 20, 25, 50, 100].map((s) => s * Math.pow(10, Math.floor(Math.log10(span)) - 1)).find((s) => span / s <= 4) || span;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
    return out;
  }

  // One panel: lines (2px) and thin bars over a shared x axis. bands: [{lo[], hi[], slot}] for the 30-day outlook.
  function panelSvg(id, name, n, series, opts) {
    const width = W(), H = opts.height || 96, top = 6, bottom = opts.axis ? 18 : 4;
    const pw = width - PADL - PADR, ph = H - top - bottom;
    const x = (i) => PADL + (n <= 1 ? 0 : (i / (n - 1)) * pw);
    const vals = [];
    series.forEach((s) => s.values.forEach((v) => { if (typeof v === 'number') vals.push(v); }));
    (opts.bands || []).forEach((b) => { b.lo.concat(b.hi).forEach((v) => { if (typeof v === 'number') vals.push(v); }); });
    let lo = opts.min ?? (vals.length ? Math.min(...vals) : 0), hi = opts.max ?? (vals.length ? Math.max(...vals) : 1);
    if (opts.floor !== undefined) hi = Math.max(hi, opts.floor);
    if (opts.fit) { const pad = Math.max(2, (hi - lo) * 0.12); lo = Math.floor(lo - pad); hi = Math.ceil(hi + pad); }
    if (hi === lo) hi = lo + 1;
    const y = (v) => top + ph - ((v - lo) / (hi - lo)) * ph;
    const ticks = niceTicks(lo, hi);
    const grid = ticks.map((t) => `<line class="gl" x1="${PADL}" x2="${width - PADR}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/>
      <text class="yl" x="${PADL - 4}" y="${(y(t) + 3).toFixed(1)}">${esc(t)}</text>`).join('');
    const xs = (opts.xticks || []).map(([i, label]) => `<line class="xg" x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${top}" y2="${top + ph}"/>
      ${opts.axis ? `<text class="xl" x="${x(i).toFixed(1)}" y="${H - 5}">${esc(label)}</text>` : ''}`).join('');
    const bands = (opts.bands || []).map((b) => {
      const up = b.hi.map((v, i) => (typeof v === 'number' ? `${x(i).toFixed(1)},${y(v).toFixed(1)}` : null)).filter(Boolean);
      const dn = b.lo.map((v, i) => (typeof v === 'number' ? `${x(i).toFixed(1)},${y(v).toFixed(1)}` : null)).filter(Boolean).reverse();
      return up.length ? `<polygon class="band s${b.slot}" points="${up.concat(dn).join(' ')}"/>` : '';
    }).join('');
    const barSeries = series.filter((s) => s.bar);
    const bw = Math.max(1.5, Math.min(10, pw / n - 2) / Math.max(1, barSeries.length));
    const marks = series.map((s) => {
      if (s.bar) {
        const k = barSeries.indexOf(s);
        return s.values.map((v, i) => {
          if (!(typeof v === 'number' && v > 0)) return '';
          const bx = x(i) - (bw * barSeries.length) / 2 + k * bw, by = y(v), hgt = Math.max(1, top + ph - by);
          return `<rect class="bar s${s.slot}" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${Math.max(1, bw - (barSeries.length > 1 ? 1 : 0)).toFixed(1)}" height="${hgt.toFixed(1)}" rx="${Math.min(2, bw / 2).toFixed(1)}"/>`;
        }).join('');
      }
      let dpath = '', pen = false;
      s.values.forEach((v, i) => {
        if (typeof v !== 'number') { pen = false; return; }
        dpath += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        pen = true;
      });
      return `<path class="ln s${s.slot}${s.dash ? ' dash' : ''}" d="${dpath}"/>`;
    }).join('');
    const nowLine = opts.nowAt !== undefined ? `<line class="nowl" x1="${x(opts.nowAt).toFixed(1)}" x2="${x(opts.nowAt).toFixed(1)}" y1="${top}" y2="${top + ph}"/>` : '';
    return `<div class="wxd-panel"><div class="pn">${esc(name)}</div>
      <svg viewBox="0 0 ${width} ${H}" width="${width}" height="${H}" role="img" aria-label="${esc(name)} chart">
        ${grid}${xs}${bands}${marks}${nowLine}
        <line class="xh" x1="-100" x2="-100" y1="${top}" y2="${top + ph}"/>
        ${series.filter((s) => !s.bar).map((s) => `<circle class="dot s${s.slot}" r="4" cx="-100" cy="-100"
          data-ys="${s.values.map((v) => (typeof v === 'number' ? y(v).toFixed(1) : '')).join(',')}"/>`).join('')}
      </svg></div>`; // the dots and crosshair are moved by scrub()
  }

  // A whole chart: readout line, panels, and what's needed to scrub it.
  function chartHtml(id, n, labels, panels, xticks, readRows) {
    const width = W();
    const pw = width - PADL - PADR;
    const svgs = panels.map((p, k) => panelSvg(id, p.name, n, p.series, { ...p, xticks, axis: k === panels.length - 1, height: k === panels.length - 1 ? (p.height || 96) + 14 : p.height }));
    // keep each panel's own y scale for moving the dots
    charts[id] = { n, labels, readRows, panels, pw, width };
    return `<div class="wxd-chart" data-chart="${esc(id)}">
      <div class="wxd-read" aria-live="polite">${readRows(0)}</div>
      ${svgs.join('')}
    </div>`;
  }

  function scrub(el, clientX) {
    const id = el.dataset.chart, c = charts[id];
    if (!c) return;
    const svg = el.querySelector('svg');
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    const scale = c.width / r.width;
    const px = (clientX - r.left) * scale;
    const i = Math.max(0, Math.min(c.n - 1, Math.round(((px - PADL) / c.pw) * (c.n - 1))));
    if (el.dataset.at === String(i)) return;
    el.dataset.at = String(i);
    const x = PADL + (c.n <= 1 ? 0 : (i / (c.n - 1)) * c.pw);
    el.querySelectorAll('.xh').forEach((l) => { l.setAttribute('x1', x); l.setAttribute('x2', x); });
    el.querySelectorAll('.dot').forEach((dot) => {
      const yv = dot.dataset.ys.split(',')[i];
      if (yv) { dot.setAttribute('cx', x); dot.setAttribute('cy', yv); } else dot.setAttribute('cx', -100);
    });
    el.querySelector('.wxd-read').innerHTML = c.readRows(i);
  }

  // Legend chips that turn series on and off. Color follows the series, never its position.
  function legend(on) {
    return `<div class="wxd-legend" role="group" aria-label="Show on the chart">${SERIES.map((s) =>
      `<button type="button" class="chip${on.includes(s.key) ? ' on' : ''}" data-wx-series="${esc(s.key)}" aria-pressed="${on.includes(s.key)}">
        <i class="${s.bar ? 'sq' : 'ln'} s${s.slot}" aria-hidden="true"></i>${esc(s.label)}</button>`).join('')}</div>`;
  }

  function hourlyChart(fx, hours) {
    const { h, now } = fx;
    const idx = [];
    for (let i = now; i < Math.min(h.time.length, now + hours + 1); i++) idx.push(i);
    const on = seriesOn();
    const panels = [];
    Object.entries(PANELS).forEach(([pk, p]) => {
      const ss = SERIES.filter((s) => s.panel === pk && on.includes(s.key));
      if (!ss.length) return;
      panels.push({ ...p, key: pk, series: ss.map((s) => ({ ...s, values: idx.map((i) => s.get(h, i)) })) });
    });
    const xticks = idx.map((i, k) => [k, h.time[i]]).filter(([, t]) => Number(t.slice(11, 13)) % 6 === 0)
      .map(([k, t]) => [k, t.slice(11, 13) === '00' ? dayName(t.slice(0, 10)) : hourTag(t)]);
    const read = (k) => {
      const i = idx[k];
      const vals = SERIES.filter((s) => on.includes(s.key)).map((s) => {
        const v = s.get(h, i);
        return `<span><i class="${s.bar ? 'sq' : 'ln'} s${s.slot}" aria-hidden="true"></i>${esc(s.label)} <b>${typeof v === 'number' ? esc(s.fmt(v)) : '–'}</b></span>`;
      }).join('');
      return `<div class="when">${esc(k === 0 ? 'Now' : `${dayName(h.time[i].slice(0, 10))} ${clock(h.time[i])}`)} · ${glyph(h.weather_code[i], h.is_day[i] === 1)} ${esc(describe(h.weather_code[i]))}</div><div class="vals">${vals}</div>`;
    };
    if (!panels.length) return `${legend(on)}<p class="muted">Pick something above to chart.</p>`;
    return legend(on) + chartHtml(`h${hours}`, idx.length, idx.map((i) => h.time[i]), panels, xticks, read);
  }

  // ---------- Forecast ----------
  function nextTwoHours(fc) {
    const m = fc.minutely_15;
    if (!m || !m.time || !m.time.length) return '';
    const amt = m.precipitation.map((v) => v || 0);
    const any = amt.findIndex((v) => v >= 0.003);
    const snow = (m.snowfall || []).some((v) => v > 0);
    const what = snow ? 'Snow' : 'Rain';
    let line;
    const wetNow = amt[0] >= 0.003;
    if (wetNow) {
      const stop = amt.findIndex((v) => v < 0.003);
      line = stop > 0 ? `${what} ending around ${clock(m.time[stop])}.` : `${what} continuing for the next two hours.`;
    } else line = any >= 0 ? `${what} starting around ${clock(m.time[any])}.` : 'No rain expected in the next two hours.';
    line = line.replace(/\.\./g, '.');
    const top = Math.max(0.05, ...amt);
    const bars = m.time.map((t, i) => {
      const v = amt[i], hgt = v > 0 ? Math.max(4, (v / top) * 56) : 0;
      return `<div class="mcol"><div class="mbar-wrap"><div class="mbar" style="height:${hgt.toFixed(0)}px" title="${esc(inch(v))}″"></div></div>
        <div class="mv">${v > 0 ? esc(inch(v)) : ''}</div><div class="mt">${esc(clock(t, true).replace('midnight', '12a').replace('noon', '12p'))}</div><div class="mp">${esc(m.precipitation_probability ? m.precipitation_probability[i] : '')}%</div></div>`;
    }).join('');
    return `<section class="wxd-card" aria-label="Next two hours">
      <h2 class="sc label">Next 2 Hours</h2><p class="wxd-lede">${esc(line)}</p>
      <div class="mins" role="table" aria-label="Rain every 15 minutes, inches, with chance">${bars}</div>
      <p class="wxd-note">Inches of ${snow ? 'rain or snow' : 'rain'} every 15 minutes, with the chance underneath.</p></section>`;
  }

  // Hour-by-hour list (also the table view of the chart).
  function hourRows(fx, idx) {
    const { h } = fx;
    return `<div class="wxd-hours" role="table">${idx.map((i) => `<div class="hr" role="row">
      <span class="t" role="cell">${esc(hourTag(h.time[i]))}</span><span role="cell">${glyph(h.weather_code[i], h.is_day[i] === 1)}</span>
      <span class="v" role="cell">${deg(h.temperature_2m[i])}</span><span class="p" role="cell">${esc(h.precipitation_probability[i] ?? 0)}%</span>
      <span class="w" role="cell">${esc(r0(h.wind_speed_10m[i]))}–${esc(r0(h.wind_gusts_10m[i]))} mph ${esc(compass(h.wind_direction_10m[i]))}</span></div>`).join('')}</div>`;
  }

  function tenDay(fx) {
    const { d, today } = fx;
    const days = [];
    for (let i = today; i < Math.min(d.time.length, today + 10); i++) days.push(i);
    const lo = Math.min(...days.map((i) => d.temperature_2m_min[i])), hi = Math.max(...days.map((i) => d.temperature_2m_max[i]));
    const pct = (v) => (((v - lo) / (hi - lo || 1)) * 100).toFixed(1);
    return `<section class="wxd-card" aria-label="Ten-day forecast"><h2 class="sc label">10 Days</h2>
      ${days.map((i) => {
        const hrs = fx.dayHours(i);
        return `<details class="dayrow"><summary>
          <span class="dn">${esc(i === today ? 'Today' : dayName(d.time[i]))}</span><span class="dg">${glyph(d.weather_code[i])}</span>
          <span class="dp">${d.precipitation_probability_max[i] >= 10 ? `${esc(d.precipitation_probability_max[i])}%` : ''}</span>
          <span class="dlo">${deg(d.temperature_2m_min[i])}</span>
          <span class="rng"><i style="left:${pct(d.temperature_2m_min[i])}%;right:${(100 - pct(d.temperature_2m_max[i])).toFixed(1)}%"></i></span>
          <span class="dhi">${deg(d.temperature_2m_max[i])}</span></summary>
          <p class="wxd-day">${esc(describe(d.weather_code[i]))}. ${d.precipitation_sum[i] > 0 ? `${esc(inches(d.precipitation_sum[i]))} of rain${d.snowfall_sum[i] > 0 ? `, ${esc(inches(d.snowfall_sum[i]))} of snow` : ''}. ` : ''}Wind to ${esc(r0(d.wind_speed_10m_max[i]))} mph, gusts ${esc(r0(d.wind_gusts_10m_max[i]))}. UV ${esc(Math.round(d.uv_index_max[i] ?? 0))}.</p>
          ${hourRows(fx, hrs)}</details>`;
      }).join('')}</section>`;
  }

  // The 30-day outlook from the 31 GFS ensemble runs: the middle run, and the band 8 in 10 runs fall inside.
  function quant(arr, q) {
    const a = arr.filter((v) => typeof v === 'number').sort((x, y) => x - y);
    if (a.length < 10) return null;
    const p = (a.length - 1) * q, i = Math.floor(p);
    return a[i] + (a[Math.min(a.length - 1, i + 1)] - a[i]) * (p - i);
  }
  function members(daily, base, i) {
    return Object.keys(daily).filter((k) => k === base || k.startsWith(`${base}_member`)).map((k) => daily[k][i]);
  }
  function thirtyDay(data, fx) {
    const e = data.ens && data.ens.daily;
    if (!e || !e.time) return '<section class="wxd-card"><h2 class="sc label">30-Day Outlook</h2><p class="muted">Not available right now.</p></section>';
    const start = Math.max(0, e.time.indexOf(fx.d.time[fx.today]));
    const idx = [];
    for (let i = start; i < e.time.length && idx.length < 30; i++) if (quant(members(e, 'temperature_2m_max', i), 0.5) !== null) idx.push(i);
    const st = idx.map((i) => {
      const hiM = members(e, 'temperature_2m_max', i), loM = members(e, 'temperature_2m_min', i), pr = members(e, 'precipitation_sum', i).filter((v) => typeof v === 'number');
      return { date: e.time[i], hi: quant(hiM, 0.5), hi1: quant(hiM, 0.1), hi9: quant(hiM, 0.9), lo: quant(loM, 0.5), lo1: quant(loM, 0.1), lo9: quant(loM, 0.9),
        wet: pr.length ? Math.round((pr.filter((v) => v >= 0.04).length / pr.length) * 100) : null };
    });
    if (st.length < 3) return '<section class="wxd-card"><h2 class="sc label">30-Day Outlook</h2><p class="muted">Not available right now.</p></section>';
    const xticks = st.map((s, k) => [k, s.date]).filter(([k]) => k % 7 === 0).map(([k, t]) => [k, monthDay(t)]);
    const panels = [
      { name: 'Highs and lows °F (band: 8 in 10 model runs)', fit: true, height: 130,
        series: [{ key: 'hi', label: 'High', slot: 1, values: st.map((s) => s.hi) }, { key: 'lo', label: 'Low', slot: 2, values: st.map((s) => s.lo) }],
        bands: [{ slot: 1, lo: st.map((s) => s.hi1), hi: st.map((s) => s.hi9) }, { slot: 2, lo: st.map((s) => s.lo1), hi: st.map((s) => s.lo9) }] },
      { name: 'Chance of a wet day %', min: 0, max: 100, height: 70, series: [{ key: 'wet', label: 'Wet day', slot: 1, bar: true, values: st.map((s) => s.wet) }] },
    ];
    const read = (k) => {
      const s = st[k];
      const spread = Math.round(s.hi9 - s.hi1);
      const conf = spread <= 6 ? 'high confidence' : spread <= 12 ? 'medium confidence' : 'low confidence';
      return `<div class="when">${esc(dayName(s.date, true))}, ${esc(monthDay(s.date))} · ${esc(conf)}</div><div class="vals">
        <span><i class="ln s1" aria-hidden="true"></i>High <b>${esc(r0(s.hi))}°</b> <span class="muted">(${esc(r0(s.hi1))}–${esc(r0(s.hi9))}°)</span></span>
        <span><i class="ln s2" aria-hidden="true"></i>Low <b>${esc(r0(s.lo))}°</b> <span class="muted">(${esc(r0(s.lo1))}–${esc(r0(s.lo9))}°)</span></span>
        <span><i class="sq s1" aria-hidden="true"></i>Wet day <b>${esc(s.wet ?? '–')}%</b></span></div>`;
    };
    const weeks = [0, 7, 14, 21].map((a) => st.slice(a, a + 7)).filter((w) => w.length).map((w, k) => {
      const avg = (f) => w.reduce((s, x) => s + f(x), 0) / w.length;
      const spread = avg((x) => x.hi9 - x.hi1);
      return `<tr><th scope="row">${esc(monthDay(w[0].date))}–${esc(monthDay(w[w.length - 1].date))}</th><td>${deg(avg((x) => x.hi))} / ${deg(avg((x) => x.lo))}</td>
        <td>${esc(Math.round(avg((x) => x.wet || 0)))}%</td><td>${esc(spread <= 6 ? 'High' : spread <= 12 ? 'Medium' : 'Low')}</td></tr>`;
    }).join('');
    return `<section class="wxd-card" aria-label="Thirty-day outlook"><h2 class="sc label">30-Day Outlook</h2>
      <p class="wxd-lede">The line is the middle of 31 runs of the American GFS model; the shading is where 8 in 10 runs land. Wider shading means a less certain forecast.</p>
      <div class="wxd-legend static"><span class="chip on"><i class="ln s1" aria-hidden="true"></i>Highs</span><span class="chip on"><i class="ln s2" aria-hidden="true"></i>Lows</span><span class="chip on"><i class="sq s1" aria-hidden="true"></i>Wet day chance</span></div>
      ${chartHtml('m30', st.length, st.map((s) => s.date), panels, xticks, read)}
      <table class="wxd-table weeks"><thead><tr><th scope="col">Week</th><th scope="col">High / low</th><th scope="col">Wet days</th><th scope="col">Confidence</th></tr></thead><tbody>${weeks}</tbody></table>
    </section>`;
  }

  let hourlySpan = 24;
  function forecast(data) {
    const fx = frame(data.fc);
    const idx = [];
    for (let i = fx.now; i < Math.min(fx.h.time.length, fx.now + hourlySpan + 1); i++) idx.push(i);
    return `${nextTwoHours(data.fc)}
      <section class="wxd-card" aria-label="Hourly forecast"><h2 class="sc label">Hour by Hour</h2>
        <div class="seg" role="tablist">${[24, 48].map((n) => `<button type="button" role="tab" data-wx-span="${n}" aria-selected="${hourlySpan === n}">Next ${n} hours</button>`).join('')}</div>
        <div id="wx-hourly">${hourlyChart(fx, hourlySpan)}</div>
        <details class="wxd-list"><summary>Hour-by-hour list</summary>${hourRows(fx, idx)}</details>
      </section>
      ${tenDay(fx)}
      ${thirtyDay(data, fx)}`;
  }

  // ---------- the page ----------
  const subNav = (on) => `<nav class="subtabs scroll" aria-label="Weather">${SUBS.map(([k, n]) =>
    `<a href="#weather${k === 'overview' ? '' : `/${k}`}"${k === on ? ' aria-current="page"' : ''}>${esc(n)}</a>`).join('')}</nav>`;

  function alertsHtml(alerts) {
    return (alerts || []).map((a) => `<div class="wx-alert">⚠︎ ${esc(a.event)}${a.ends ? ` until ${esc(new Date(a.ends).toLocaleString('en-US',
      { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }))}` : ''}${a.headline ? `<div class="wx-alert-h">${esc(a.headline)}</div>` : ''}</div>`).join('');
  }

  let lastSub = 'overview', lastData = null, viewEl = null;
  function draw() {
    if (!viewEl || !lastData) return;
    const d = lastData;
    const age = Math.round((Date.now() - d.at) / 60000);
    const head = `${subNav(lastSub)}<div class="wxd-head"><span class="sc">Weather · ${esc(d.place.name)}</span>
      <a class="more" href="#settings">Change</a></div>`;
    let live = null;
    try { live = JSON.parse(localStorage.getItem('bd-live')); } catch { /* none */ }
    const alerts = alertsHtml(live && live.weather && live.weather.alerts);
    if (lastSub === 'radar') { drawRadar(head + alerts, d); return; }
    if (window.BDWxMap) window.BDWxMap.unmount();
    const more = window.BDWxMore;
    let body;
    try {
      body = lastSub === 'forecast' ? forecast(d) : lastSub === 'activities' && more ? more.activities(d)
        : lastSub === 'marine' && more ? more.marineShell()
        : lastSub === 'travel' && window.BDWxTravel ? window.BDWxTravel.shell(d)
        : lastSub === 'advanced' && window.BDWxAdv ? window.BDWxAdv.shell() : overview(d);
    } catch (e) { body = `<p class="muted">Couldn’t read the forecast (${esc(e.message)}).</p>`; }
    drawnW = W();
    viewEl.innerHTML = `${head}${alerts}${body}<p class="wxd-src">Forecast: Open-Meteo (NOAA GFS, HRRR and other models) · Alerts: National Weather Service ·
      ${d.stale ? 'Offline copy, ' : ''}updated ${age < 1 ? 'just now' : `${age} min ago`}.</p>`;
    if (lastSub === 'overview' && window.BDWxAir) window.BDWxAir.fill(d, marineForce);
    if (lastSub === 'activities' && more) more.fillWeekend();
    if (lastSub === 'marine' && more) more.fillMarine(marineForce);
    if (lastSub === 'travel' && window.BDWxTravel) window.BDWxTravel.fill(d, marineForce);
    if (lastSub === 'advanced' && window.BDWxAdv) window.BDWxAdv.fill(d, marineForce);
    marineForce = false;
    const on = viewEl.querySelector('.subtabs [aria-current]');
    if (on) on.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }
  let marineForce = false;

  // The Radar page: the map library and the map code load only the first time it's opened.
  let mapReady = null;
  function loadScript(src) {
    return new Promise((ok, fail) => { const t = document.createElement('script'); t.src = src; t.onload = ok; t.onerror = fail; document.head.appendChild(t); });
  }
  function needMap() {
    if (!mapReady) {
      ['/vendor/leaflet/leaflet.css', '/vendor/maplibre/maplibre-gl.css'].forEach((href) => {
        const css = document.createElement('link');
        css.rel = 'stylesheet'; css.href = href;
        document.head.appendChild(css);
      });
      // MapLibre draws the base map and place names sharply on the iPhone's screen. If it can't load,
      // the map falls back to plain OpenStreetMap pictures (see wxmap.js).
      const sharp = () => loadScript('/vendor/maplibre/maplibre-gl.js').then(() => loadScript('/vendor/maplibre/leaflet-maplibre-gl.js')).catch(() => {});
      mapReady = loadScript('/vendor/leaflet/leaflet.js').then(sharp).then(() => loadScript('/wxmap.js')).catch((e) => { mapReady = null; throw e; });
    }
    return mapReady;
  }
  let mountedFor = null;
  async function drawRadar(head, d) {
    const key = `${d.place.lat},${d.place.lon}`;
    if (mountedFor === key && viewEl.querySelector('#wxm')) return; // already showing; don't reset the map
    viewEl.innerHTML = `${head}<div id="wx-radar"><div class="skeleton"><div style="height:360px"></div></div></div>
      <p class="wxd-src">Map: © OpenStreetMap contributors · Radar: NWS NEXRAD and NOAA HRRR via Iowa Environmental Mesonet ·
      Satellite: NASA GIBS · Lightning, warnings, water temperatures, surge and hurricanes: NOAA nowCOAST · Bay stations: NOAA Tides & Currents.</p>`;
    mountedFor = null;
    try {
      await needMap();
      const box = viewEl.querySelector('#wx-radar');
      if (!box || lastSub !== 'radar') return;
      window.BDWxMap.mount(box, d.place);
      mountedFor = key;
    } catch {
      const box = viewEl.querySelector('#wx-radar');
      if (box) box.innerHTML = '<p class="muted">Couldn’t load the map. Check your connection and pull down to try again.</p>';
    }
  }

  async function show(view, sub, force) {
    if (force) { mountedFor = null; marineForce = true; }
    if (['activities', 'travel', 'advanced'].includes(sub) && window.BDWxMore) window.BDWxMore.loadPrefs().then(() => { if (lastSub === 'activities') draw(); else if (lastSub === 'travel') draw(); });
    viewEl = view;
    lastSub = SUBS.some(([k]) => k === sub) ? sub : 'overview';
    const want = lastSub;
    if (!lastData) view.innerHTML = `${subNav(lastSub)}<div class="skeleton"><div style="height:120px"></div><div style="height:300px"></div></div>`;
    else draw();
    try {
      const got = await load(force);
      const changed = got !== lastData;
      lastData = got;
      if (viewEl === view && changed && want === lastSub) draw();
    } catch (e) {
      if (!lastData) view.innerHTML = `${subNav(lastSub)}<p class="muted" style="margin-top:16px">Couldn’t reach the weather service. Pull down to try again.</p>`;
    }
  }

  // ---------- touch and taps ----------
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.wxd-chart');
    if (!el) return;
    scrub(el, e.clientX);
    const move = (ev) => scrub(el, ev.clientX);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || e.buttons) return;
    const el = e.target.closest('.wxd-chart');
    if (el) scrub(el, e.clientX);
  });
  document.addEventListener('click', (e) => {
    const s = e.target.closest('[data-wx-series]');
    if (s) {
      const on = seriesOn().slice();
      const k = s.dataset.wxSeries, at = on.indexOf(k);
      if (at >= 0) on.splice(at, 1); else on.push(k);
      localStorage.setItem('bd-wx-series', JSON.stringify(on));
      redrawHourly();
      return;
    }
    const sp = e.target.closest('[data-wx-span]');
    if (sp) {
      hourlySpan = Number(sp.dataset.wxSpan) === 48 ? 48 : 24;
      document.querySelectorAll('[data-wx-span]').forEach((b) => b.setAttribute('aria-selected', String(Number(b.dataset.wxSpan) === hourlySpan)));
      redrawHourly();
      const list = document.querySelector('.wxd-list');
      if (list) { const fx = frame(lastData.fc); const idx = []; for (let i = fx.now; i < Math.min(fx.h.time.length, fx.now + hourlySpan + 1); i++) idx.push(i); list.innerHTML = `<summary>Hour-by-hour list</summary>${hourRows(fx, idx)}`; }
    }
  });
  function redrawHourly() {
    const box = document.getElementById('wx-hourly');
    if (box && lastData) box.innerHTML = hourlyChart(frame(lastData.fc), hourlySpan);
  }
  let rt = null;
  // Redraw the charts when the width changes (turning the phone), not when Safari's toolbar slides in and out.
  let drawnW = 0;
  window.addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      if (W() === drawnW || !document.querySelector('.wxd-chart')) return;
      if (lastSub === 'forecast' && lastData) draw();
    }, 250);
  });

  window.BDWeather = { show, outlook, frame, moon, outdoorScore, describe, redraw: () => draw(),
    H: { deg, r0, clock, compass, inches, tclass, glyph, describe, dayName, monthDay, hourTag, aqiWord, frame, moon },  leave: () => { mountedFor = null; if (window.BDWxMap) window.BDWxMap.unmount(); } };
})();

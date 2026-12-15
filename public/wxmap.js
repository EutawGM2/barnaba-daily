// Barnaba Daily: the Weather tab's live map (Radar). Loaded only when the Radar page opens.
// Every source is free and needs no key, and the phone asks each one directly:
//   base map: CARTO (OpenStreetMap data) · radar: NWS NEXRAD mosaic via Iowa Environmental Mesonet (IEM)
//   future radar: NOAA HRRR model via IEM · satellite: NASA GIBS (GOES-East GeoColor)
//   lightning, warnings, sea temperatures, surge, hurricanes: NOAA nowCOAST
//   numbers on the map: Open-Meteo · Bay water temperatures: NOAA Tides & Currents · tap for alerts: NWS
(() => {
  'use strict';

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const IEM = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0';
  const NOWCOAST = 'https://nowcoast.noaa.gov/geoserver/ows';
  const NY = { timeZone: 'America/New_York' };
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v === null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full */ } },
  };

  // Where the map can jump to. "home" is the weather location from Settings.
  const PRESETS = [
    ['home', 'Neighborhood', null, 13],
    ['sp', 'Severna Park & Annapolis', [39.03, -76.51], 11],
    ['bal', 'Baltimore metro', [39.29, -76.62], 10],
    ['mdde', 'MD, DC & DE', [38.95, -76.35], 8],
    ['midatl', 'Mid-Atlantic', [39.4, -76.8], 7],
    ['east', 'Eastern US', [37, -80], 5],
    ['us', 'National', [38.5, -96], 4],
    ['atl', 'Atlantic basin', [25, -60], 3],
  ];

  // Picture layers that can be stacked. Radar and future radar share the timeline.
  const OVERLAYS = [
    ['radar', 'Radar'],
    ['future', 'Future radar'],
    ['sat', 'Satellite'],
    ['lightning', 'Lightning'],
    ['warn', 'Warnings'],
    ['flood', 'Flood & surge'],
    ['tropics', 'Hurricanes'],
    ['sst', 'Water temps'],
  ];
  // Numbers on the map: one set at a time, so they stay readable.
  const LABELS = [
    ['none', 'None'],
    ['temp', 'Temperature'],
    ['wind', 'Wind'],
    ['ptype', 'Rain or snow'],
    ['snow', 'Snow'],
    ['aqi', 'Air quality'],
    ['smoke', 'Smoke'],
    ['bay', 'Bay water'],
  ];
  const BAY_STATIONS = [
    ['8574680', 'Baltimore'], ['8575512', 'Annapolis'], ['8573364', 'Tolchester Beach'], ['8573927', 'Chesapeake City'],
    ['8571892', 'Cambridge'], ['8577330', 'Solomons Island'], ['8571421', 'Bishops Head'], ['8594900', 'Washington, DC'],
    ['8557380', 'Lewes'], ['8570283', 'Ocean City Inlet'], ['8632200', 'Kiptopeke'],
  ];

  let timeline = null, L = null, map = null, home = null, frames = [], frameAt = 0, timer = null, labelLayer = null, labelReq = 0;
  let glPlaces = null, placeSource = null, placeIds = []; // the sharp map's town names, when it's on
  const pics = {}; // overlay key → Leaflet layer (not the radar frames)

  const dark = () => {
    const t = document.documentElement.dataset.theme;
    return t === 'dark' || (t !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  };
  const fmtTime = (ms) => new Date(ms).toLocaleTimeString('en-US', { ...NY, hour: 'numeric', minute: '2-digit' })
    .replace(' AM', ' a.m.').replace(' PM', ' p.m.');
  const fmtDayTime = (ms) => {
    const d = new Date(ms), now = new Date();
    const same = d.toLocaleDateString('en-US', NY) === now.toLocaleDateString('en-US', NY);
    return `${same ? '' : `${d.toLocaleDateString('en-US', { ...NY, weekday: 'short' })} `}${fmtTime(ms)}`;
  };

  // ---------- the page ----------
  function html(state) {
    const chip = (attr, [k, n], on) => `<button type="button" class="chip${on ? ' on' : ''}" ${attr}="${k}" aria-pressed="${on}">${esc(n)}</button>`;
    return `<div class="wxm-presets" role="group" aria-label="Map area">${PRESETS.map((p) => chip('data-wxm-go', p, state.preset === p[0])).join('')}</div>
      <div class="wxm-wrap"><div id="wxm" class="wxd-map" aria-label="Weather map"></div>
        <div class="wxm-stamp" id="wxm-stamp"></div></div>
      <div class="wxm-time" id="wxm-time">
        <button type="button" class="wxm-play" data-wxm-play aria-label="Play">▶︎</button>
        <input type="range" id="wxm-slider" min="0" max="0" value="0" aria-label="Radar time">
        <span class="wxm-when" id="wxm-when">Loading radar…</span>
      </div>
      <div class="wxm-group"><div class="sc wxm-h">Layers</div>
        <div class="wxd-legend" role="group" aria-label="Layers">${OVERLAYS.map((o) => chip('data-wxm-layer', o, state.on.includes(o[0]))).join('')}</div></div>
      <div class="wxm-group"><div class="sc wxm-h">Numbers on the map</div>
        <div class="wxd-legend" role="group" aria-label="Numbers on the map">${LABELS.map((o) => chip('data-wxm-label', o, state.label === o[0])).join('')}</div></div>
      <div class="wxm-key" id="wxm-key"></div>
      <p class="wxd-note">Tap anywhere on the map for the conditions and any warnings at that spot.
        Live traffic isn’t included: there’s no free traffic map without signing up for a key.</p>`;
  }

  function state() {
    const s = store.get('bd-wxm', null) || {};
    return { preset: s.preset || 'sp', on: Array.isArray(s.on) ? s.on : ['radar', 'warn'], label: s.label || 'none' };
  }
  const save = (patch) => store.set('bd-wxm', { ...state(), ...patch });

  // ---------- radar timeline ----------
  async function json(u) {
    const r = await fetch(u);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  // Past radar: the latest NEXRAD mosaic and the 10 before it, 5 minutes apart.
  // Future radar: the latest HRRR run, every 15 minutes for the next 6 hours.
  async function buildFrames(on) {
    clearFrames();
    const out = [];
    let latest = Date.now();
    if (on.includes('radar')) {
      try { latest = Date.parse((await json('https://mesonet.agron.iastate.edu/data/gis/images/4326/USCOMP/n0q_0.json')).meta.valid); } catch { /* use now */ }
      for (let m = 50; m >= 0; m -= 5) {
        out.push({ t: latest - m * 60000, kind: 'radar', url: `${IEM}/nexrad-n0q-900913${m ? `-m${String(m).padStart(2, '0')}m` : ''}/{z}/{x}/{y}.png` });
      }
    }
    if (on.includes('future')) {
      try {
        const init = Date.parse((await json('https://mesonet.agron.iastate.edu/data/gis/images/4326/hrrr/refd_0000.json')).model_init_utc);
        const from = on.includes('radar') ? latest : Date.now() - 15 * 60000;
        for (let m = 15; m <= 1080; m += 15) {
          const t = init + m * 60000;
          if (t <= from) continue;
          if (t > Date.now() + 6 * 3600000) break;
          out.push({ t, kind: 'future', url: `${IEM}/hrrr::REFD-F${String(m).padStart(4, '0')}-0/{z}/{x}/{y}.png` });
        }
      } catch { /* no future radar right now */ }
    }
    frames = out;
    const slider = document.getElementById('wxm-slider');
    if (!slider) return;
    slider.max = String(Math.max(0, frames.length - 1));
    // Start on "now": the newest radar picture, or the first forecast one.
    const nowIdx = frames.reduce((a, f, i) => (f.kind === 'radar' ? i : a), 0);
    show(nowIdx);
    document.getElementById('wxm-time').hidden = !frames.length;
  }

  function clearFrames() {
    stop();
    frames.forEach((f) => { if (f.layer && map) map.removeLayer(f.layer); });
    frames = [];
  }

  function frameLayer(i) {
    const f = frames[i];
    if (!f) return null;
    if (!f.layer) {
      f.layer = L.tileLayer(f.url, { pane: 'radar', opacity: 0, maxNativeZoom: f.kind === 'future' ? 9 : 10, maxZoom: 18,
        attribution: f.kind === 'future' ? 'Future radar: NOAA HRRR via IEM' : 'Radar: NWS NEXRAD via IEM' });
      f.layer.addTo(map);
    }
    return f.layer;
  }

  function show(i) {
    if (!frames.length || !map) { setWhen(''); return; }
    frameAt = Math.max(0, Math.min(frames.length - 1, i));
    frames.forEach((f, k) => { if (f.layer) f.layer.setOpacity(k === frameAt ? 0.78 : 0); });
    frameLayer(frameAt).setOpacity(0.78);
    frameLayer(frameAt + 1); // load the next picture ahead of time
    const f = frames[frameAt];
    const slider = document.getElementById('wxm-slider');
    if (slider) slider.value = String(frameAt);
    const past = f.t <= Date.now() + 60000;
    setWhen(`${f.kind === 'future' ? 'Forecast' : 'Radar'} · ${fmtDayTime(f.t)}${f.kind === 'radar' && frameAt === frames.findLastIndex((x) => x.kind === 'radar') ? ' (latest)' : ''}`,
      f.kind === 'future' && !past);
  }
  function setWhen(text, future) {
    const w = document.getElementById('wxm-when'), st = document.getElementById('wxm-stamp');
    if (w) w.textContent = text;
    if (st) { st.textContent = text; st.className = `wxm-stamp${future ? ' fut' : ''}`; st.hidden = !text; }
  }

  function play() {
    if (frames.length < 2) return;
    frames.forEach((_, i) => frameLayer(i)); // fetch every picture so the loop runs smoothly
    const btn = document.querySelector('[data-wxm-play]');
    if (btn) { btn.textContent = '❚❚'; btn.setAttribute('aria-label', 'Pause'); }
    clearInterval(timer);
    timer = setInterval(() => {
      if (!document.getElementById('wxm')) { stop(); return; }
      show(frameAt >= frames.length - 1 ? 0 : frameAt + 1);
    }, frames[frameAt] && frames[frameAt].kind === 'future' ? 650 : 550);
  }
  function stop() {
    clearInterval(timer);
    timer = null;
    const btn = document.querySelector('[data-wxm-play]');
    if (btn) { btn.textContent = '▶︎'; btn.setAttribute('aria-label', 'Play'); }
  }

  // ---------- picture layers ----------
  // Bigger pictures (512 px) mean fewer faint seams between them, and fewer requests.
  const wms = (layers, opts = {}) => L.tileLayer.wms(NOWCOAST, { layers, format: 'image/png', transparent: true, version: '1.1.1', tileSize: 512,
    attribution: 'NOAA nowCOAST', pane: opts.pane || 'pics', opacity: opts.opacity ?? 0.75 });

  function makePic(k) {
    if (k === 'sat') {
      return L.tileLayer('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/GOES-East_ABI_GeoColor/default/default/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png',
        { maxNativeZoom: 7, maxZoom: 18, opacity: 0.8, pane: 'sat', attribution: 'Satellite: NASA GIBS, NOAA GOES-East' });
    }
    if (k === 'lightning') return wms('lightning_detection:ldn_lightning_strike_density', { opacity: 0.9 });
    if (k === 'warn') return wms('alerts:watches_warnings_advisories', { opacity: 0.55 });
    if (k === 'flood') return wms('stofs3d:stofs3d_atlc_water_disturbance,tropical_storm_surge:inundation', { opacity: 0.6 });
    if (k === 'tropics') {
      return wms(['tropical_cyclones:tropical_cyclone_cone_of_uncertainty_forecast', 'tropical_cyclones:tropical_cyclone_watches_warnings',
        'tropical_cyclones:tropical_cyclone_current_wind_extent', 'tropical_cyclones:tropical_cyclone_track_forecast',
        'tropical_cyclones:tropical_cyclone_intensity_forecast', 'tropical_cyclones:active_tropical_cyclones'].join(','), { opacity: 0.85 });
    }
    if (k === 'sst') return wms('sea_surface_temperature:nasa_sport_sea_surface_temperature', { opacity: 0.7, pane: 'sat' });
    return null;
  }

  function applyOverlays(on) {
    OVERLAYS.forEach(([k]) => {
      if (k === 'radar' || k === 'future') return;
      if (on.includes(k)) {
        if (!pics[k]) pics[k] = makePic(k);
        if (pics[k] && !map.hasLayer(pics[k])) pics[k].addTo(map);
      } else if (pics[k] && map.hasLayer(pics[k])) map.removeLayer(pics[k]);
    });
    const want = on.filter((k) => k === 'radar' || k === 'future').join();
    if (want !== timeline) { timeline = want; buildFrames(on); } // other layers leave the timeline where it is
    key();
  }

  // ---------- numbers on the map ----------
  const tclass = (t) => (t <= 32 ? 't-freeze' : t < 50 ? 't-cold' : t < 70 ? 't-mild' : t < 85 ? 't-warm' : 't-hot');
  const aqiLevel = (a) => (a <= 50 ? 'good' : a <= 100 ? 'warn' : a <= 200 ? 'serious' : 'critical');
  const smokeWord = (p) => (p < 12 ? 'Clear' : p < 35 ? 'Hazy' : p < 55 ? 'Smoky' : 'Heavy smoke');
  function ptype(code) {
    if (code === 66 || code === 67 || code === 56 || code === 57) return ['Ice', 'ice'];
    if (code >= 71 && code <= 77 || code === 85 || code === 86) return ['Snow', 'snow'];
    if (code >= 95) return ['Storm', 'storm'];
    if (code >= 51) return ['Rain', 'rain'];
    return ['Dry', 'dry'];
  }

  // Numbers go on towns and cities, never on a grid: the biggest places first, and only where a label fits without
  // touching another one, the zoom buttons or the time stamp. The sharp map supplies the towns it knows about at
  // this zoom; without it, a short list of the region's towns and the country's big cities.
  const MAX_LABELS = 12;
  const CLASS_RANK = { city: 0, town: 1, village: 2, suburb: 3, hamlet: 4 };
  const TOWNS = [
    ['Baltimore', 39.29, -76.61, 0], ['Washington', 38.9, -77.04, 0], ['Annapolis', 38.98, -76.49, 1], ['Wilmington', 39.74, -75.55, 1],
    ['Dover', 39.16, -75.52, 1], ['Frederick', 39.41, -77.41, 1], ['Salisbury', 38.36, -75.6, 1], ['Hagerstown', 39.64, -77.72, 1],
    ['Ocean City', 38.34, -75.08, 1], ['Easton', 38.77, -76.08, 2], ['Cambridge', 38.56, -76.08, 2], ['Columbia', 39.2, -76.86, 1],
    ['Glen Burnie', 39.16, -76.62, 2], ['Severna Park', 39.07, -76.55, 2], ['Arnold', 39.03, -76.5, 3], ['Pasadena', 39.11, -76.57, 3],
    ['Odenton', 39.08, -76.7, 3], ['Edgewater', 38.96, -76.55, 3], ['Kent Island', 38.95, -76.3, 3], ['Chestertown', 39.21, -76.07, 2],
    ['Towson', 39.4, -76.6, 2], ['Bel Air', 39.54, -76.35, 2], ['Westminster', 39.58, -77, 2], ['Laurel', 39.1, -76.85, 2],
    ['Bowie', 38.94, -76.73, 2], ['Waldorf', 38.62, -76.94, 2], ['Solomons', 38.32, -76.45, 3], ['Lexington Park', 38.27, -76.45, 2],
    ['Rehoboth Beach', 38.72, -75.08, 2], ['Newark', 39.68, -75.75, 2], ['Elkton', 39.61, -75.83, 2], ['Rockville', 39.08, -77.15, 2],
    ['Alexandria', 38.8, -77.05, 1], ['Fredericksburg', 38.3, -77.46, 1], ['Richmond', 37.54, -77.44, 0], ['Philadelphia', 39.95, -75.17, 0],
    ['Harrisburg', 40.27, -76.88, 1], ['Lancaster', 40.04, -76.31, 1], ['York', 39.96, -76.73, 1], ['Atlantic City', 39.36, -74.42, 1],
    ['Cape May', 38.94, -74.91, 2], ['Norfolk', 36.85, -76.29, 0], ['Charlottesville', 38.03, -78.48, 1], ['Winchester', 39.19, -78.16, 1],
    ['New York', 40.71, -74, 0], ['Boston', 42.36, -71.06, 0], ['Pittsburgh', 40.44, -80, 0], ['Raleigh', 35.78, -78.64, 0],
    ['Charlotte', 35.23, -80.84, 0], ['Atlanta', 33.75, -84.39, 0], ['Miami', 25.76, -80.19, 0], ['Orlando', 28.54, -81.38, 0],
    ['Chicago', 41.88, -87.63, 0], ['Detroit', 42.33, -83.05, 0], ['Nashville', 36.16, -86.78, 0], ['New Orleans', 29.95, -90.07, 0],
    ['Dallas', 32.78, -96.8, 0], ['Houston', 29.76, -95.37, 0], ['Denver', 39.74, -104.99, 0], ['Minneapolis', 44.98, -93.27, 0],
    ['Kansas City', 39.1, -94.58, 0], ['Phoenix', 33.45, -112.07, 0], ['Los Angeles', 34.05, -118.24, 0], ['San Francisco', 37.77, -122.42, 0],
    ['Seattle', 47.61, -122.33, 0], ['Salt Lake City', 40.76, -111.89, 0], ['St. Louis', 38.63, -90.2, 0], ['Buffalo', 42.89, -78.88, 0],
  ];
  function glTowns() {
    return new Promise((ok) => {
      let done = false;
      const read = () => {
        if (done) return;
        done = true;
        const seen = new Set(), out = [];
        let feats = [];
        try { feats = glPlaces.querySourceFeatures(placeSource, { sourceLayer: 'place' }); } catch { /* not ready */ }
        for (const f of feats) {
          const p = f.properties || {};
          if (!(p.class in CLASS_RANK) || !f.geometry || f.geometry.type !== 'Point') continue;
          const name = p['name:en'] || p.name_en || p.name;
          if (!name || seen.has(name)) continue;
          seen.add(name);
          const [lon, lat] = f.geometry.coordinates;
          out.push({ name, lat, lon, pr: CLASS_RANK[p.class] * 100 + (Number(p.rank) || 50) });
        }
        ok(out);
      };
      if (glPlaces.loaded()) read();
      else { glPlaces.once('idle', read); setTimeout(read, 4000); }
    });
  }
  async function towns(tall) {
    // The map's towns plus the built-in list, which fills in when zoomed out (the map shows few towns then).
    const list = glPlaces && placeSource ? await glTowns() : [];
    const have = new Set(list.map((t) => t.name));
    for (const [name, lat, lon, r] of TOWNS) if (!have.has(name)) list.push({ name, lat, lon, pr: r * 100 + 60 });
    const size = map.getSize();
    const taken = [[0, 0, 52, 96], [size.x - 190, 0, size.x, 46], [size.x - 250, size.y - 42, size.x, size.y]]; // zoom buttons, time stamp, credits
    const out = [];
    for (const t of list.sort((a, b) => a.pr - b.pr)) {
      if (out.length >= MAX_LABELS) break;
      const pt = map.latLngToContainerPoint([t.lat, t.lon]);
      const w = Math.max(44, t.name.length * 7.4) + 20, h = tall ? 62 : 46;
      const box = [pt.x - w / 2 - 5, pt.y - h / 2 - 5, pt.x + w / 2 + 5, pt.y + h / 2 + 5];
      if (box[0] < 0 || box[1] < 0 || box[2] > size.x || box[3] > size.y) continue;
      if (taken.some((b) => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) continue;
      taken.push(box);
      out.push(t);
    }
    return out;
  }
  // While numbers are showing, the map's own town names step aside (each number carries its town's name).
  function mapTownNames(show) {
    if (!glPlaces) return;
    for (const id of placeIds) { try { glPlaces.setLayoutProperty(id, 'visibility', show ? 'visible' : 'none'); } catch { /* not loaded yet */ } }
  }

  async function drawLabels() {
    const kind = state().label;
    const req = ++labelReq;
    if (labelLayer) { map.removeLayer(labelLayer); labelLayer = null; }
    mapTownNames(kind === 'none' || kind === 'bay');
    if (kind === 'none') return;
    const marks = [];
    const putRaw = (lat, lon, inner, cls = '') => marks.push(L.marker([lat, lon], { interactive: false, keyboard: false,
      icon: L.divIcon({ className: `wxm-lab ${cls}`, html: inner, iconSize: null }) }));
    const put = putRaw;
    try {
      if (kind === 'bay') {
        const got = await Promise.allSettled(BAY_STATIONS.map(([id]) => json('https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?'
          + `station=${id}&product=water_temperature&date=latest&units=english&time_zone=lst_ldt&format=json&application=barnaba_daily`)));
        got.forEach((g, i) => {
          if (g.status !== 'fulfilled' || !g.value.data) return;
          const m = g.value.metadata, v = Number(g.value.data[0].v);
          if (!Number.isFinite(v)) return;
          put(Number(m.lat), Number(m.lon), `<b class="${tclass(v)}">${Math.round(v)}°</b><small>${esc(BAY_STATIONS[i][1])}</small>`, 'water');
        });
      } else {
        const places = await towns(['wind', 'snow', 'smoke'].includes(kind)); // these cards have three lines
        if (req !== labelReq || !map) return;
        if (!places.length) return;
        const pts = places.map((t) => [Math.round(t.lat * 100) / 100, Math.round(t.lon * 100) / 100]);
        const lat = pts.map((p) => p[0]).join(','), lon = pts.map((p) => p[1]).join(',');
        const aq = kind === 'aqi' || kind === 'smoke';
        const u = aq
          ? `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm2_5`
          : `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch`
            + '&current=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,weather_code,snow_depth,is_day&daily=snowfall_sum&forecast_days=2&timezone=auto';
        let rows = await json(u);
        if (!Array.isArray(rows)) rows = [rows];
        rows.forEach((r, i) => {
          const c = r.current || {}, [la, lo] = places[i] ? [places[i].lat, places[i].lon] : [r.latitude, r.longitude];
          const town = places[i] ? `<small>${esc(places[i].name)}</small>` : '';
          const put = (a, b, inner, cls) => putRaw(a, b, inner + town, cls);
          if (kind === 'temp' && typeof c.temperature_2m === 'number') put(la, lo, `<b class="${tclass(c.temperature_2m)}">${Math.round(c.temperature_2m)}°</b>`);
          if (kind === 'wind' && typeof c.wind_speed_10m === 'number') {
            put(la, lo, `<i class="arw" style="transform:rotate(${(c.wind_direction_10m + 180) % 360}deg)">↑</i><b>${Math.round(c.wind_speed_10m)}</b><small>g${Math.round(c.wind_gusts_10m)}</small>`);
          }
          if (kind === 'ptype') { const [w, k] = ptype(c.weather_code); put(la, lo, `<b>${w}</b>`, `pt-${k}`); }
          if (kind === 'snow') {
            const depth = (c.snow_depth || 0) * 39.37; // meters → inches
            const next = ((r.daily && r.daily.snowfall_sum) || []).reduce((s, v) => s + (v || 0), 0);
            put(la, lo, `<b>${depth >= 0.5 ? `${depth.toFixed(depth < 10 ? 1 : 0)}″` : '0″'}</b><small>${next >= 0.1 ? `+${next.toFixed(1)}″ by tmrw` : 'none coming'}</small>`);
          }
          if (kind === 'aqi' && typeof c.us_aqi === 'number') put(la, lo, `<span class="lvl lvl-${aqiLevel(c.us_aqi)}"><i></i>${c.us_aqi}</span>`);
          if (kind === 'smoke' && typeof c.pm2_5 === 'number') put(la, lo, `<b>${Math.round(c.pm2_5)}</b><small>${smokeWord(c.pm2_5)}</small>`);
        });
      }
    } catch {
      put(map.getCenter().lat, map.getCenter().lng, '<small>Couldn’t load these numbers. Try again in a minute.</small>', 'err');
    }
    if (req !== labelReq || !map) return;
    labelLayer = L.layerGroup(marks).addTo(map);
  }

  // ---------- the key under the map ----------
  function key() {
    const s = state(), el = document.getElementById('wxm-key');
    if (!el) return;
    const rows = [];
    if (s.on.includes('radar') || s.on.includes('future')) {
      rows.push('<div class="kr"><span class="kl">Radar</span><span class="ramp dbz"></span><span class="ends"><span>Light</span><span>Heavy</span><span>Hail</span></span></div>');
    }
    if (s.on.includes('future')) rows.push('<div class="kr kt">Future radar is the HRRR model’s guess, updated every hour. Its pictures are marked “Forecast”.</div>');
    if (s.on.includes('lightning')) rows.push('<div class="kr kt">Lightning: strike density from the national detection network, last 15 minutes. Yellow to red = more strikes.</div>');
    if (s.on.includes('warn')) rows.push('<div class="kr kt">Warnings: National Weather Service colors. Red = warning, orange and yellow = watches, others = advisories. Tap for details.</div>');
    if (s.on.includes('flood')) rows.push('<div class="kr kt">Flood & surge: water above or below normal tide along the coast and the Bay (NOAA STOFS model), plus hurricane surge maps when one is issued.</div>');
    if (s.on.includes('tropics')) rows.push('<div class="kr kt">Hurricanes: National Hurricane Center cones, tracks and coastal watches. Blank when no storms are active.</div>');
    if (s.on.includes('sst')) rows.push('<div class="kr kt">Water temps: satellite sea and Bay surface temperatures (NASA SPoRT). Blue = colder, red = warmer.</div>');
    if (s.on.includes('sat')) rows.push('<div class="kr kt">Satellite: GOES-East, true color by day and infrared clouds at night, about every 10 minutes.</div>');
    if (s.label === 'aqi') rows.push('<div class="kr kt">Air quality index: green good, yellow moderate, orange unhealthy for sensitive groups, red unhealthy.</div>');
    if (s.label === 'smoke') rows.push('<div class="kr kt">Smoke: fine particles (PM2.5) in micrograms per cubic meter. Under 12 is clear air.</div>');
    if (s.label === 'wind') rows.push('<div class="kr kt">Wind: arrows point where the wind is blowing; mph, with gusts after “g”.</div>');
    if (s.label === 'snow') rows.push('<div class="kr kt">Snow: inches on the ground now, and expected through tomorrow.</div>');
    if (s.label === 'bay') rows.push('<div class="kr kt">Bay water: latest readings from NOAA tide stations.</div>');
    el.innerHTML = rows.join('');
  }

  // ---------- tap for conditions and alerts ----------
  async function tapped(e) {
    const { lat, lng } = e.latlng;
    const pop = L.popup({ maxWidth: 260, className: 'wxm-pop' }).setLatLng(e.latlng).setContent('Checking…').openOn(map);
    const [fc, al] = await Promise.allSettled([
      json(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}&current=temperature_2m,weather_code,wind_speed_10m,wind_gusts_10m&temperature_unit=fahrenheit&wind_speed_unit=mph`),
      json(`https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lng.toFixed(4)}`),
    ]);
    let out = '';
    if (fc.status === 'fulfilled' && fc.value.current) {
      const c = fc.value.current;
      out += `<b>${Math.round(c.temperature_2m)}°</b> · ${esc(window.BDWeather ? window.BDWeather.describe(c.weather_code) : '')} · wind ${Math.round(c.wind_speed_10m)} mph, gusts ${Math.round(c.wind_gusts_10m)}`;
    }
    if (al.status === 'fulfilled') {
      const list = (al.value.features || []).map((f) => f.properties).filter((p) => p && p.status === 'Actual');
      out += list.length ? list.slice(0, 4).map((p) => `<div class="pa"><b>${esc(p.event)}</b>${p.ends || p.expires ? ` until ${esc(fmtDayTime(Date.parse(p.ends || p.expires)))}` : ''}<br><small>${esc((p.headline || '').slice(0, 160))}</small></div>`).join('')
        : '<div class="pa muted">No warnings or advisories here.</div>';
    } else if (lat < 18 || lat > 72 || lng > -60) out += '<div class="pa muted">Warnings cover the US only.</div>';
    if (map && pop.isOpen()) pop.setContent(out || 'Nothing to show here.');
  }

  // ---------- mounting ----------
  function go(id) {
    const p = PRESETS.find((x) => x[0] === id) || PRESETS[1];
    const center = p[0] === 'home' ? home : p[2];
    map.setView(center, p[3]);
  }

  // The base map. OpenFreeMap's gray map (free, no key), drawn by MapLibre so roads and place names stay sharp on
  // the iPhone's screen, in two layers: the land and roads under the weather, the place names over it.
  // Without WebGL, or if OpenFreeMap doesn't answer, OpenStreetMap's own map pictures, toned down to gray.
  const OSM = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
  function canGL() {
    try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
  }
  function rasterBase(m) {
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      { maxZoom: 18, className: `wxm-base${dark() ? ' night' : ''}`, attribution: OSM }).addTo(m);
  }
  function baseMap(m) {
    if (!L.maplibreGL || !window.maplibregl || !canGL()) { rasterBase(m); return; }
    const night = dark();
    fetch(`https://tiles.openfreemap.org/styles/${night ? 'dark' : 'positron'}`).then((r) => {
      if (!r.ok) throw new Error(`style ${r.status}`);
      return r.json();
    }).then((st) => {
      if (map !== m) return; // the page moved on
      const labels = st.layers.filter((l) => l.type === 'symbol').map((l) => ({
        ...l,
        // Darker (night: lighter) writing with a halo, so names read clearly over the radar colors.
        paint: { ...l.paint, 'text-color': night ? '#e6e6e6' : '#1a1a1a', 'text-halo-color': night ? 'rgba(0,0,0,.85)' : 'rgba(255,255,255,.9)', 'text-halo-width': 1.4 },
      }));
      // (The map credits come from the style itself.)
      const base = L.maplibreGL({ interactive: false, style: { ...st, layers: st.layers.filter((l) => l.type !== 'symbol') } }).addTo(m);
      // The night style names a fill pattern it doesn't ship; a blank one keeps the console quiet.
      const gl = base.getMaplibreMap();
      gl.on('styleimagemissing', (e) => { if (!gl.hasImage(e.id)) gl.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) }); });
      const top = L.maplibreGL({ interactive: false, pane: 'labels', style: { ...st, layers: labels } }).addTo(m);
      glPlaces = top.getMaplibreMap();
      const towns = labels.filter((l) => l['source-layer'] === 'place' && !/state|country|continent/.test(l.id));
      placeIds = towns.map((l) => l.id);
      placeSource = towns.length ? towns[0].source : null;
      if (state().label !== 'none') drawLabels(); // now they can sit on the map's own towns
    }).catch((e) => {
      console.warn('sharp map unavailable', e);
      if (map === m) rasterBase(m);
    });
  }

  function mount(container, place) {
    unmount();
    L = window.L;
    home = [place.lat, place.lon];
    const s = state();
    container.innerHTML = html(s);
    map = L.map('wxm', { zoomControl: true, attributionControl: true, worldCopyJump: true, minZoom: 3, maxZoom: 16 });
    map.attributionControl.setPrefix('');
    ['sat', 'radar', 'pics', 'labels'].forEach((n, i) => { map.createPane(n).style.zIndex = String(250 + i * 50); });
    map.getPane('labels').style.pointerEvents = 'none';
    baseMap(map);
    L.circleMarker(home, { radius: 6, weight: 2, color: '#fff', fillColor: '#C0392B', fillOpacity: 1, pane: 'labels', interactive: false }).addTo(map);
    go(s.preset);
    map.on('click', tapped);
    let mt = null;
    map.on('moveend', () => { clearTimeout(mt); mt = setTimeout(() => { if (state().label !== 'none' && state().label !== 'bay') drawLabels(); }, 350); });
    applyOverlays(s.on);
    drawLabels();
    setTimeout(() => map && map.invalidateSize(), 50);
  }

  function unmount() {
    stop();
    timeline = null;
    frames = [];
    Object.keys(pics).forEach((k) => delete pics[k]);
    labelLayer = null;
    if (map) { map.remove(); map = null; }
  }

  // ---------- taps ----------
  document.addEventListener('click', (e) => {
    if (!map) return;
    const g = e.target.closest('[data-wxm-go]');
    if (g) {
      save({ preset: g.dataset.wxmGo });
      document.querySelectorAll('[data-wxm-go]').forEach((b) => { const on = b === g; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      go(g.dataset.wxmGo);
      return;
    }
    const l = e.target.closest('[data-wxm-layer]');
    if (l) {
      const on = state().on.slice(), k = l.dataset.wxmLayer, at = on.indexOf(k);
      if (at >= 0) on.splice(at, 1); else on.push(k);
      save({ on });
      l.classList.toggle('on', at < 0); l.setAttribute('aria-pressed', String(at < 0));
      applyOverlays(on);
      return;
    }
    const n = e.target.closest('[data-wxm-label]');
    if (n) {
      save({ label: n.dataset.wxmLabel });
      document.querySelectorAll('[data-wxm-label]').forEach((b) => { const on = b === n; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      drawLabels();
      key();
      return;
    }
    if (e.target.closest('[data-wxm-play]')) { if (timer) stop(); else play(); }
  });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'wxm-slider' && map) { stop(); show(Number(e.target.value)); }
  });

  window.BDWxMap = { mount, unmount };
})();

// Barnaba Daily: the Weather tab's Travel page. Plain JavaScript, no build step.
// Pick a destination and a departure time; the phone asks a free OpenStreetMap route service for the drive, works out
// when you'll pass each point, and asks Open-Meteo for the weather at that place and hour (one request for all
// points). Official alerts along the way come from the National Weather Service. All free, no keys.
// Extra destinations are picked in the app and kept in D1 with the other weather settings, never in this file.
(() => {
  'use strict';

  const W = () => window.BDWeather.H;
  const M = () => window.BDWxMore;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const getJson = (u, opts) => fetch(u, opts).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));

  // The usual places around the territory (town centers).
  const SAVED = [
    { name: 'Baltimore', lat: 39.2904, lon: -76.6122 },
    { name: 'Washington, DC', lat: 38.9072, lon: -77.0369 },
    { name: 'Wilmington', lat: 39.7447, lon: -75.5484 },
    { name: 'Frederick', lat: 39.4143, lon: -77.4105 },
    { name: 'Eastern Shore (Easton)', lat: 38.7743, lon: -76.0763 },
    { name: 'Philadelphia', lat: 39.9526, lon: -75.1652 },
    { name: 'Ocean City', lat: 38.3365, lon: -75.0849 },
    { name: 'Rehoboth Beach', lat: 38.7209, lon: -75.0760 },
  ];
  // Towns and cities, to name the points along a drive: [name, lat, lon]. From GeoNames (cities over 10,000 people,
  // plus smaller towns where nothing bigger is near).
  const TOWNS = [["Philadelphia",39.952,-75.164],["Washington",38.895,-77.036],["Baltimore",39.29,-76.612],["Arlington",38.881,-77.104],["Alexandria",38.805,-77.047],["Allentown",40.608,-75.49],["Edison",40.519,-74.412],["Columbia",39.24,-76.839],["Trenton",40.217,-74.743],["Reading",40.336,-75.927],["Germantown",39.173,-77.272],["Camden",39.926,-75.12],["Bethlehem",40.626,-75.37],["Silver Spring",38.991,-77.026],["Centreville",38.84,-77.429],["Wilmington",39.746,-75.547],["Cherry Hill",39.935,-75.031],["Frederick",39.414,-77.411],["Waldorf",38.625,-76.939],["Glen Burnie",39.163,-76.625],["Gaithersburg",39.143,-77.201],["Rockville",39.084,-77.153],["Dale City",38.637,-77.311],["Ellicott City",39.267,-76.798],["Dundalk",39.251,-76.521],["Bethesda",38.981,-77.1],["Vineland",39.486,-75.026],["Bensalem",40.105,-74.951],["Lancaster",40.038,-76.306],["Reston",38.969,-77.341],["South Vineland",39.446,-75.029],["Bowie",38.943,-76.73],["New Brunswick",40.486,-74.452],["Abington",40.121,-75.118],["Towson",39.401,-76.602],["Jackson",39.776,-74.862],["Levittown",40.155,-74.829],["Plainfield",40.634,-74.407],["Leesburg",39.116,-77.564],["Parsippany",40.858,-74.426],["Havertown",39.981,-75.309],["Harrisburg",40.274,-76.884],["Oxford Circle",40.05,-75.072],["South Bel Air",39.533,-76.337],["Aspen Hill",39.08,-77.073],["East Brunswick",40.428,-74.416],["Wheaton",39.04,-77.055],["McLean",38.934,-77.177],["Gwynn Oak",39.333,-76.693],["Charlottesville",38.029,-78.477],["Altoona",40.519,-78.395],["Potomac",39.018,-77.209],["Bridgewater",40.601,-74.648],["Severn",39.137,-76.698],["York",39.963,-76.728],["North Brunswick",40.454,-74.482],["North Bethesda",39.045,-77.119],["Ashburn",39.044,-77.487],["Sicklerville",39.717,-74.969],["State College",40.793,-77.86],["Mount Laurel",39.934,-74.891],["Manassas",38.751,-77.475],["Catonsville",39.272,-76.732],["Lake Ridge",38.688,-77.298],["Burke",38.793,-77.272],["Annandale",38.83,-77.196],["Annapolis",38.979,-76.492],["Hagerstown",39.642,-77.72],["Dover",39.158,-75.524],["Essex",39.309,-76.475],["Atlantic City",39.364,-74.423],["Olney",40.041,-75.124],["West Oak Lane",40.069,-75.166],["Hillsborough",40.506,-74.674],["Hanover",39.193,-76.724],["Severna Park",39.07,-76.545],["Sewell",39.767,-75.144],["Odenton",39.084,-76.7],["Ewing",40.27,-74.8],["Mechanicsville",37.609,-77.373],["Clinton",38.765,-76.898],["Mount Pleasant",38.931,-77.041],["Linton Hall",38.76,-77.575],["Oxon Hill-Glassmanor",38.796,-76.975],["Norristown",40.121,-75.34],["Oakton",38.881,-77.301],["Chester",39.848,-75.358],["Olney",39.153,-77.067],["Newark",39.684,-75.75],["Oak Hill",38.926,-77.402],["Suitland-Silver Hill",38.847,-76.926],["Chillum",38.964,-76.991],["Cobbs Creek",39.948,-75.24],["Somerton",40.123,-75.015],["Salisbury",38.361,-75.599],["Bustleton",40.083,-75.032],["Randallstown",39.367,-76.795],["College Park",38.981,-76.937],["Overbrook",39.989,-75.243],["Willingboro",40.028,-74.869],["Wayne",40.044,-75.388],["Pikesville",39.374,-76.722],["Parkville",39.377,-76.54],["Owings Mills",39.42,-76.78],["Eldersburg",39.404,-76.95],["Springfield",38.789,-77.187],["Princeton",40.349,-74.659],["Perry Hall",39.413,-76.464],["Millville",39.402,-75.039],["Fredericksburg",38.303,-77.461],["Drexel Hill",39.947,-75.292],["Sterling",39.006,-77.429],["Port Richmond",39.993,-75.1],["Crofton",39.002,-76.687],["Winchester",39.186,-78.163],["Easton",40.688,-75.221],["Mercerville-Hamilton Square",40.231,-74.672],["Laurel",39.099,-76.848],["Reisterstown",39.47,-76.832],["Randolph",40.848,-74.581],["Edgewood",39.419,-76.294],["Lebanon",40.341,-76.411],["Middle River",39.334,-76.439],["Springfield",39.928,-75.336],["Bridgeton",39.427,-75.234],["Whitehall Township",40.667,-75.5],["Short Pump",37.65,-77.612],["Vincentown",39.934,-74.748],["North Potomac",39.083,-77.265],["Scaggsville",39.145,-76.9],["South Plainfield",40.579,-74.412],["Pasadena",39.119,-76.571],["Greenbelt",39.005,-76.876],["South Riding",38.921,-77.504],["Hunt Valley",39.5,-76.641],["Fort Washington",38.707,-77.023],["Fairland",39.076,-76.958],["Baileys Crossroads",38.85,-77.13],["Ilchester",39.226,-76.789],["Arnold",39.032,-76.503],["Landover",38.934,-76.897],["Chantilly",38.894,-77.431],["Pottstown",40.245,-75.65],["Basking Ridge",40.706,-74.549],["Woodlawn",38.731,-77.117],["Pleasantville",39.39,-74.524],["Chambersburg",39.938,-77.661],["Middletown",39.45,-75.716],["Rose Hill",38.789,-77.113],["King of Prussia",40.089,-75.396],["West Chester",39.961,-75.608],["Tysons",38.919,-77.231],["Lake Shore",39.107,-76.485],["Bear",39.629,-75.658],["Glassboro",39.703,-75.112],["Carlisle",40.201,-77.189],["Camp Springs",38.804,-76.907],["Greater Upper Marlboro",38.831,-76.748],["Westminster",39.575,-76.996],["Lorton",38.704,-77.228],["Morristown",40.797,-74.482],["Dover",40.884,-74.562],["Ballenger Creek",39.373,-77.435],["Lanham-Seabrook",38.968,-76.851],["Limerick",40.231,-75.522],["Martinsburg",39.456,-77.964],["Lindenwold",39.824,-74.998],["Culpeper",38.473,-77.997],["White Oak",39.04,-76.993],["Nicetown-Tioga",40.01,-75.164],["Redland",39.145,-77.144],["Frankford",39.329,-76.545],["Beltsville",39.035,-76.907],["Laurel",37.643,-77.509],["Denville",40.892,-74.477],["Phoenixville",40.13,-75.515],["Easton",38.774,-76.076],["Lansdale",40.242,-75.284],["Buckhall",38.732,-77.431],["Sudley",38.793,-77.497],["Wolf Trap",38.94,-77.286],["Madison",40.76,-74.417],["Fort Hunt",38.733,-77.058],["Cherry Hill",38.57,-77.267],["Parole",38.981,-76.545],["Lutherville-Timonium",39.44,-76.611],["Elkton",39.607,-75.833],["Aberdeen",39.51,-76.164],["Williamstown",39.686,-74.995],["Hanover",39.801,-76.983],["Great Falls",38.998,-77.288],["Warren Township",40.608,-74.518],["Damascus",39.288,-77.204],["Merrifield",38.874,-77.227],["Cloverly",39.108,-76.998],["Front Royal",38.918,-78.194],["Horsham",40.178,-75.129],["Cinnaminson",39.997,-74.993],["Hammonton",39.637,-74.802],["Springdale",39.881,-74.97],["Brooklyn Park",39.228,-76.616],["Glasgow",39.605,-75.745],["Hershey",40.286,-76.65],["Moorestown-Lenola",39.966,-74.964],["Bradley Gardens",40.563,-74.655],["Berkeley Heights",40.683,-74.443],["Roxborough",40.038,-75.222],["Middlesex",40.573,-74.493],["Falls Church",38.882,-77.171],["Ephrata",40.18,-76.179],["Princeton Meadows",40.332,-74.564],["Pottsville",40.686,-76.195],["Clarksburg",39.239,-77.279],["Hockessin",39.788,-75.697],["Havre de Grace",39.549,-76.092],["Franklin Park",40.436,-74.555],["Colonial Park",40.301,-76.81],["Coatesville",39.983,-75.824],["Newington",38.738,-77.185],["Weigelstown",39.984,-76.822],["Kettering",38.885,-76.815],["Canton",39.28,-76.567],["Riviera Beach",39.167,-76.508],["Joppatowne",39.414,-76.358],["Lumberton",39.966,-74.805],["Cambridge",38.563,-76.079],["Forestville",38.845,-76.875],["Broadlands",39.018,-77.52],["Green Valley",39.309,-77.297],["Fairfax Station",38.801,-77.326],["Bennsville",38.609,-77.012],["Pennsville",39.653,-75.517],["California",38.3,-76.507],["Lakeside",37.608,-77.477],["Sugarland Run",39.038,-77.375],["Anacostia",38.867,-76.984],["Landenberg",39.777,-75.771],["Ocean Pines",38.395,-75.156],["Lexington Park",38.267,-76.454],["Elizabethtown",40.153,-76.603],["Chesapeake Ranch Estates-Drum Point",38.35,-76.419],["Gainesville",38.796,-77.614],["Bellmawr",39.868,-75.095],["Haddonfield",39.892,-75.038],["Emmaus",40.54,-75.497],["Brentwood Village",38.921,-76.984],["Ocean City",39.278,-74.575],["Smyrna",39.3,-75.605],["Browns Mills",39.973,-74.583],["Pike Creek Valley",39.736,-75.698],["Summerfield",38.905,-76.868],["Waynesboro",39.756,-77.578],["Broomall",39.981,-75.357],["Halfway",39.621,-77.759],["Rosaryville",38.757,-76.81],["Somers Point",39.318,-74.595],["Accokeek",38.668,-77.028],["Pine Hill",39.784,-74.992],["Ventnor City",39.34,-74.477],["Manville",40.541,-74.588],["Columbia",40.034,-76.504],["Linthicum",39.205,-76.653],["Benning Road",38.89,-76.938],["Milford",38.913,-75.428],["Marlton",39.891,-74.922],["Woodbury",39.838,-75.153],["Lake Monticello",37.923,-78.335],["Warrenton",38.713,-77.795],["Sunbury",40.863,-76.794],["Hackettstown",40.854,-74.829],["Villas",39.029,-74.939],["Purcellville",39.137,-77.715],["Mechanicsburg",40.214,-77.009],["Quakertown",40.442,-75.342],["Columbus",40.073,-74.721],["Bedminster",40.426,-75.179],["Doylestown",40.31,-75.13],["Lewistown",40.599,-77.571],["Gettysburg",39.831,-77.231],["Seaford",38.641,-75.611],["Ashland",37.759,-77.48],["Smithville",39.494,-74.457],["Lake of the Woods",38.334,-77.76],["Shamokin",40.789,-76.559],["Blandon",40.441,-75.887],["Georgetown",38.69,-75.385],["Huntingdon",40.485,-78.01],["Tamaqua",40.797,-75.969],["Stevensville",38.981,-76.314],["Taneytown",39.658,-77.174],["Aquia Harbour",38.463,-77.389],["Strasburg",38.989,-78.359],["Washington",40.758,-74.979],["Thurmont",39.624,-77.411],["Hampstead",39.605,-76.85],["Red Lion",39.901,-76.606],["Brunswick",39.314,-77.628],["Red Lion",40.481,-75.616],["Charles Town",39.289,-77.86],["Chesapeake Beach",38.686,-76.535],["Shady Side",38.842,-76.512],["Mount Carmel",40.797,-76.412],["Shippensburg",40.051,-77.52],["Oxford",39.785,-75.979],["Tyrone",40.671,-78.239],["Lehighton",40.834,-75.714],["Woodstock",38.882,-78.506],["Bangor",40.866,-75.207],["Poolesville",39.146,-77.417],["Birdsboro",40.265,-75.804],["Chestertown",39.209,-76.067],["Kutztown",40.517,-75.777],["Orange",38.245,-78.111],["Shenandoah",40.82,-76.201],["Manheim",40.163,-76.395],["Luray",38.665,-78.459],["Flemington",40.512,-74.859],["Centreville",39.042,-76.066],["New Freedom",39.738,-76.701],["King George",38.268,-77.184],["Bealeton",38.572,-77.764],["Hamburg",40.556,-75.982],["Denton",38.885,-75.827],["Berryville",39.152,-77.982],["Slatington",40.748,-75.612],["Egg Harbor City",39.529,-74.648],["Spotsylvania Courthouse",38.198,-77.588],["Millsboro",38.592,-75.291],["Pocomoke City",38.076,-75.568],["Greencastle",39.79,-77.728],["Carroll Valley",39.749,-77.383],["North Wildwood",39.001,-74.799],["Pennsburg",40.391,-75.492],["Lambertville",40.366,-74.943],["Shrewsbury",40.183,-74.529],["Golden Beach",38.49,-76.682],["Nassau",38.752,-75.188],["Harrington",38.924,-75.578],["Colonial Beach",38.255,-76.964],["High Bridge",40.667,-74.896],["Woodstown",39.651,-75.328],["Boonsboro",39.506,-77.652],["Valley Green",40.157,-76.793],["Princess Anne",38.203,-75.692],["Airville",39.832,-76.406],["Shenandoah Farms",38.982,-78.076],["Inwood",39.358,-78.04],["Jarrettsville",39.605,-76.478],["Chincoteague",37.933,-75.379],["Strasburg",39.983,-76.184],["Pleasant Gap",40.868,-77.747],["Rising Sun",39.698,-76.063],["Womelsdorf",40.362,-76.184],["Bedford",40.019,-78.504],["Philipsburg",40.896,-78.221],["Federalsburg",38.694,-75.772],["Crisfield",37.983,-75.854],["Matamoras",40.44,-76.933],["Lake Meade",39.985,-77.037],["Roaring Spring",40.336,-78.391]];
  const BAY_BRIDGE = [38.9935, -76.3818];

  // ======================================================================== the route
  const ROUTERS = ['https://routing.openstreetmap.de/routed-car/route/v1/driving/', 'https://router.project-osrm.org/route/v1/driving/'];
  async function route(from, to) {
    const path = `${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson&annotations=duration`;
    let last;
    for (const r of ROUTERS) {
      try {
        const j = await getJson(r + path);
        if (j.routes && j.routes[0]) return j.routes[0];
      } catch (e) { last = e; }
    }
    throw last || new Error('no route');
  }
  const RAD = Math.PI / 180;
  const km = (a, b) => { const dy = (a[0] - b[0]) * 111.32, dx = (a[1] - b[1]) * 111.32 * Math.cos(a[0] * RAD); return Math.hypot(dx, dy); };
  const heading = (a, b) => ((Math.atan2((b[1] - a[1]) * Math.cos(a[0] * RAD), b[0] - a[0]) / RAD) + 360) % 360;
  // Points about every 15 minutes of driving (start and end included), with the seconds to reach each one and the road's heading there.
  function samples(rt) {
    const c = rt.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
    const d = rt.legs[0].annotation && rt.legs[0].annotation.duration;
    const secs = [0];
    for (let i = 1; i < c.length; i++) secs.push(secs[i - 1] + (d && d[i - 1] !== undefined ? d[i - 1] : 0));
    const total = secs[secs.length - 1] || rt.duration;
    if (!d) for (let i = 1; i < c.length; i++) secs[i] = (rt.duration * i) / (c.length - 1); // no timings: spread evenly
    const step = Math.max(900, total / 22);
    const out = [];
    for (let t = 0, i = 0; t <= total; t += step) {
      while (i < c.length - 1 && secs[i] < t) i++;
      out.push({ at: c[i], t: secs[i], hd: heading(c[Math.max(0, i - 3)], c[Math.min(c.length - 1, i + 3)]) });
    }
    if (total - out[out.length - 1].t > 300) out.push({ at: c[c.length - 1], t: total, hd: heading(c[c.length - 4] || c[0], c[c.length - 1]) });
    const bridge = c.some((p) => km(p, BAY_BRIDGE) < 1.2);
    return { pts: out, total, bridge };
  }
  function townNear(p) {
    let best = null, bd = 14;
    for (const t of TOWNS) { const k = km(p, [t[1], t[2]]); if (k < bd) { bd = k; best = t[0]; } }
    return best;
  }

  // ======================================================================== the weather along it
  const VARS = 'temperature_2m,apparent_temperature,precipitation,precipitation_probability,snowfall,weather_code,visibility,wind_speed_10m,wind_gusts_10m,wind_direction_10m';
  async function weatherAt(pts) {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${pts.map((p) => p.at[0].toFixed(3)).join(',')}&longitude=${pts.map((p) => p.at[1].toFixed(3)).join(',')}`
      + `&hourly=${VARS}&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=GMT&forecast_days=4`;
    const r = await getJson(u);
    return Array.isArray(r) ? r : [r];
  }
  async function alertsAlong(pts) {
    const pick = pts.filter((_, i) => i % Math.max(1, Math.ceil(pts.length / 5)) === 0 || i === pts.length - 1);
    const got = await Promise.all(pick.map((p) => getJson(`https://api.weather.gov/alerts/active?point=${p.at[0].toFixed(3)},${p.at[1].toFixed(3)}`, { headers: { Accept: 'application/geo+json' } }).catch(() => ({ features: [] }))));
    const seen = new Map();
    for (const g of got) for (const f of g.features || []) {
      const a = f.properties || {};
      if (a.status !== 'Actual' || /Test/.test(a.event || '')) continue;
      if (!seen.has(a.event)) seen.set(a.event, a);
    }
    return [...seen.values()];
  }
  const hourKey = (ms) => `${new Date(ms + 30 * 60000).toISOString().slice(0, 13)}:00`; // nearest hour, UTC

  // One point at one moment: what it's like and what to flag. level 0 fine, 1 caution, 2 hazard.
  const FREEZE = new Set([56, 57, 66, 67]);
  function conditions(f, ms, hd) {
    const h = f.hourly, i = h.time.indexOf(hourKey(ms));
    if (i < 0) return null;
    const v = (k) => h[k][i] ?? 0;
    const flags = [];
    const add = (lvl, text) => flags.push([lvl, text]);
    const code = v('weather_code'), rain = v('precipitation'), snow = v('snowfall'), t = v('temperature_2m'), vis = (h.visibility[i] ?? 20000) / 1609.34;
    if (FREEZE.has(code)) add(2, 'freezing rain: ice likely');
    else if (t <= 33 && rain >= 0.01 && snow === 0) add(2, 'rain near freezing: possible ice');
    else if (t <= 32 && i > 0 && (h.precipitation[i - 1] || 0) >= 0.01) add(1, 'below freezing after rain: watch for black ice');
    if (snow >= 0.5) add(2, `heavy snow (${snow.toFixed(1)}″ an hour)`); else if (snow > 0) add(1, 'snow');
    if (code >= 95) add(2, 'thunderstorms');
    if (rain >= 0.3 && !snow) add(2, 'heavy rain'); else if (rain >= 0.1 && !snow) add(1, 'steady rain');
    if (vis < 0.25) add(2, 'dense fog'); else if (vis < 1) add(1, 'fog');
    const gust = v('wind_gusts_10m'), cross = Math.abs(gust * Math.sin((v('wind_direction_10m') - hd) * RAD));
    if (cross >= 40) add(2, `crosswind gusts near ${Math.round(cross)} mph`); else if (cross >= 28) add(1, `crosswind gusts near ${Math.round(cross)} mph`);
    return { t, feels: v('apparent_temperature'), code, rain, pop: v('precipitation_probability'), snow, vis, wind: v('wind_speed_10m'), gust, dir: v('wind_direction_10m'), cross, flags,
      level: Math.max(0, ...flags.map((x) => x[0])) };
  }
  // A whole drive leaving at one moment.
  function drive(pl, fc, leave) {
    const rows = pl.pts.map((p, k) => ({ p, k, ms: leave + p.t * 1000, c: fc[k] ? conditions(fc[k], leave + p.t * 1000, p.hd) : null }));
    const level = Math.max(0, ...rows.map((r) => (r.c ? r.c.level : 0)));
    const score = rows.reduce((s, r) => s + (r.c ? r.c.flags.reduce((a, f) => a + (f[0] === 2 ? 4 : 1), 0) + (r.c.pop >= 50 ? 0.3 : 0) : 0), 0);
    return { rows, level, score, known: rows.every((r) => r.c) };
  }

  // ======================================================================== the page
  let dest = null, leaveChoice = 'now', custom = '', plan = null, busy = false;
  const places = () => [...SAVED, ...M().cachedPrefs().trips];
  const leaveAt = () => {
    const now = Date.now();
    if (leaveChoice === 'now') return now;
    if (/^\+\d$/.test(leaveChoice)) return now + Number(leaveChoice.slice(1)) * 36e5;
    if (leaveChoice === 'custom' && custom) return new Date(custom).getTime(); // local time on the phone
    return now;
  };
  const clockET = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
  const dayET = (ms) => new Date(ms).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/New_York' });
  const dur = (s) => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`; };
  const LV = ['good', 'warn', 'critical'];

  function shell(d) {
    const home = d.place;
    const mine = M().cachedPrefs().trips;
    const chips = places().map((p) => `<button type="button" class="chip" data-wxt-go='${esc(JSON.stringify(p))}' aria-pressed="${!!(dest && dest.name === p.name)}">${esc(p.name)}</button>`).join('');
    const opts = [['now', 'Now'], ['+1', 'In 1 hour'], ['+2', 'In 2 hours'], ['+3', 'In 3 hours'], ['custom', 'Pick a time']];
    return `<section class="wxd-card" aria-label="Plan a drive"><h2 class="sc label">Plan a Drive</h2>
      <p class="wxt-from">From <b>${esc(home.name)}</b> <span class="muted">(your weather location)</span></p>
      <div class="wxt-chips">${chips}</div>
      <form class="wxt-leave" data-wxt-leave><label>Leave <select name="when">${opts.map(([k, n]) => `<option value="${k}"${k === leaveChoice ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
        <input type="datetime-local" name="at" value="${esc(custom)}"${leaveChoice === 'custom' ? '' : ' hidden'}></form>
      <div id="wxt-out">${dest ? '<div class="skeleton"><div style="height:200px"></div></div>' : '<p class="muted">Pick a destination to see the weather along the drive, at the time you’ll reach each stretch.</p>'}</div>
    </section>
    <details class="wxd-card wxa-set"><summary class="sc label">Add a destination</summary>
      <form data-wxt-find><label>Place <input name="q" maxlength="80" placeholder="Town, address or business" autocomplete="off"></label>
        <div class="btn-row"><button class="btn" type="submit">Find</button></div></form>
      <div id="wxt-found"></div>
      ${mine.length ? `<ul class="wxt-mine">${mine.map((p) => `<li>${esc(p.name)} <button type="button" class="linkish" data-wxt-del="${esc(p.name)}">Remove</button></li>`).join('')}</ul>` : ''}
      <p class="muted">Up to 12 of your own, saved to your Barnaba Daily account.</p></details>
    <p class="wxd-src">Routes: OpenStreetMap (FOSSGIS / OSRM) · Weather: Open-Meteo · Alerts: National Weather Service. Drive times don’t include live traffic.</p>`;
  }

  async function fill(d, force) {
    const out = document.getElementById('wxt-out');
    if (!out || !dest) return;
    const from = d.place;
    const key = `${from.lat},${from.lon}>${dest.lat},${dest.lon}`;
    try {
      if (force || !plan || plan.key !== key || Date.now() - plan.at > 20 * 60000) {
        if (busy) return;
        busy = true;
        const rt = await route(from, dest);
        const pl = samples(rt);
        const [fc, alerts] = await Promise.all([weatherAt(pl.pts), alertsAlong(pl.pts)]);
        pl.pts.forEach((p) => { p.town = townNear(p.at); });
        plan = { key, at: Date.now(), rt, pl, fc, alerts };
      }
    } catch (e) {
      out.innerHTML = `<p class="muted">Couldn’t plan the drive (${esc(e.message)}). Pull down to try again.</p>`;
      return;
    } finally { busy = false; }
    const box = document.getElementById('wxt-out');
    if (box) box.innerHTML = render(plan, from);
  }

  function render(pl0, from) {
    const H = W(), { rt, pl, fc, alerts } = pl0;
    const leave = leaveAt();
    const dr = drive(pl, fc, leave);
    const arrive = leave + pl.total * 1000;
    const miles = Math.round(rt.distance / 1609.34);
    // Best time to leave in the next 12 hours (on the hour).
    const base = Math.ceil(Date.now() / 36e5) * 36e5;
    const tries = Array.from({ length: 13 }, (_, k) => (k === 0 ? Date.now() : base + (k - 1) * 36e5)).map((ms) => ({ ms, d: drive(pl, fc, ms) })).filter((x) => x.d.known);
    const best = tries.reduce((a, b) => (b.d.score < a.d.score - 0.5 ? b : a), tries[0]);
    const issues = [...new Map(dr.rows.flatMap((r) => (r.c ? r.c.flags.map((f) => [f[1].replace(/ near \d+ mph| \(.*\)/, ''), f]) : []))).values()];
    const verdict = !dr.known ? ['warn', 'Too far ahead for an hour-by-hour forecast.']
      : dr.level === 2 ? ['critical', `Hazards on the way: ${issues.filter((f) => f[0] === 2).map((f) => f[1]).join(', ')}.`]
        : dr.level === 1 ? ['warn', `Some trouble: ${issues.map((f) => f[1]).join(', ')}.`] : ['good', 'No weather problems expected.'];
    let bestLine = '';
    if (best && dr.known && best.d.score < dr.score - 0.5) {
      bestLine = `<p class="wxt-best">Better to leave at <b>${clockET(best.ms)}</b>${dayET(best.ms) !== dayET(Date.now()) ? ` ${dayET(best.ms)}` : ''}: ${best.d.level === 0 ? 'a clear drive' : 'fewer problems on the way'}.</p>`;
    } else if (dr.known && dr.level === 0) bestLine = '';
    const bridge = pl.bridge ? (() => {
      const r = dr.rows.reduce((a, b) => (km(b.p.at, BAY_BRIDGE) < km(a.p.at, BAY_BRIDGE) ? b : a));
      if (!r.c) return '';
      const g = Math.round(r.c.gust);
      return `<p class="wxt-bridge"><b>Bay Bridge</b> at about ${clockET(r.ms)}: wind ${Math.round(r.c.wind)} mph, gusts ${g}. ${g >= 40 ? 'Expect wind restrictions for some vehicles; check before you go.' : g >= 30 ? 'Breezy on the span; high-profile vehicles may face restrictions.' : 'No wind trouble expected.'}
        <a href="https://mdta.maryland.gov/" target="_blank" rel="noopener">MDTA</a></p>`;
    })() : '';
    const rows = dr.rows.map((r, k) => {
      const c = r.c;
      const where = k === 0 ? esc(from.name) : k === dr.rows.length - 1 ? esc(dest.name) : r.p.town ? `near ${esc(r.p.town)}` : `${Math.round((r.p.t / pl.total) * miles)} mi in`;
      if (!c) return `<tr><th scope="row">${clockET(r.ms)}</th><td>${where}</td><td colspan="2" class="muted">No forecast yet</td></tr>`;
      const fl = c.flags.length ? `<div class="wxa-why"><span class="lvl lvl-${LV[c.level]}"><i aria-hidden="true"></i></span>${esc(c.flags.map((f) => f[1]).join(', '))}</div>` : '';
      return `<tr><th scope="row">${clockET(r.ms).replace(':00', '')}</th><td>${where}${fl}</td><td>${H.glyph(c.code)} ${H.deg(c.t)}${c.pop >= 20 ? ` <span class="muted">${c.pop}%</span>` : ''}</td>
        <td>${H.compass(c.dir)} ${Math.round(c.wind)}<span class="muted">/${Math.round(c.gust)}</span></td></tr>`;
    }).join('');
    const last = dr.rows[dr.rows.length - 1];
    const arr = last && last.c ? `<p class="wxt-arrive">At ${esc(dest.name)} when you arrive: ${H.glyph(last.c.code)} ${Math.round(last.c.t)}°, ${esc(H.describe(last.c.code).toLowerCase())}, feels like ${Math.round(last.c.feels)}°.</p>` : '';
    const al = alerts.length ? `<div class="wxt-alerts">${alerts.map((a) => `<div class="wx-alert">⚠︎ ${esc(a.event)}${a.areaDesc ? `<div class="wx-alert-h">${esc(a.areaDesc.split(';').slice(0, 3).join(';'))}</div>` : ''}</div>`).join('')}</div>` : '';
    const traffic = dr.level >= 1 || alerts.length ? `<p class="wxt-traffic">Live traffic and closures: <a href="https://md511.maryland.gov/" target="_blank" rel="noopener">MD 511</a>
      · <a href="https://deldot.gov/map/index.shtml" target="_blank" rel="noopener">DelDOT</a> · <a href="https://www.511pa.com/" target="_blank" rel="noopener">511PA</a> · <a href="https://www.511virginia.org/" target="_blank" rel="noopener">511 Virginia</a></p>` : '';
    return `<p class="wxt-sum"><b>${dur(pl.total)}</b> · ${miles} mi · leave ${clockET(leave)} · arrive ${clockET(arrive)}${dayET(arrive) !== dayET(Date.now()) ? ` ${dayET(arrive)}` : ''}</p>
      <p class="wxt-verdict"><span class="lvl lvl-${verdict[0]}"><i aria-hidden="true"></i>${esc(verdict[1])}</span></p>
      ${bestLine}${al}${bridge}${arr}
      <table class="wxd-table wxt-route"><thead><tr><th>Time</th><th>Where</th><th>Weather</th><th>Wind/gust</th></tr></thead><tbody>${rows}</tbody></table>
      ${traffic}`;
  }

  // ======================================================================== taps
  const redraw = () => window.BDWeather.redraw();
  document.addEventListener('click', async (e) => {
    const go = e.target.closest('[data-wxt-go]');
    if (go) { dest = JSON.parse(go.dataset.wxtGo); redraw(); return; }
    const add = e.target.closest('[data-wxt-add]');
    if (add) {
      const p = M().cachedPrefs(), c = JSON.parse(add.dataset.wxtAdd);
      if (p.trips.length >= 12) { window.BDApp.toast('Twelve places at most. Remove one first.'); return; }
      try { await M().savePrefs({ trips: [...p.trips, c] }); window.BDApp.toast('Added'); dest = c; redraw(); } catch { window.BDApp.toast('Couldn’t save. Try again when online.'); }
      return;
    }
    const del = e.target.closest('[data-wxt-del]');
    if (del) {
      const p = M().cachedPrefs();
      try { await M().savePrefs({ trips: p.trips.filter((c) => c.name !== del.dataset.wxtDel) }); window.BDApp.toast('Removed'); if (dest && dest.name === del.dataset.wxtDel) dest = null; redraw(); } catch { window.BDApp.toast('Couldn’t save. Try again when online.'); }
    }
  });
  document.addEventListener('change', (e) => {
    const f = e.target.closest('[data-wxt-leave]');
    if (!f) return;
    leaveChoice = f.when.value;
    custom = f.at.value || custom;
    if (leaveChoice === 'custom' && !custom) { f.at.hidden = false; f.at.focus(); return; }
    redraw();
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-wxt-find]');
    if (!f) return;
    e.preventDefault();
    const q = String(new FormData(f).get('q') || '').trim();
    const box = document.getElementById('wxt-found');
    if (!q || !box) return;
    box.innerHTML = '<p class="muted">Looking…</p>';
    try {
      const got = await getJson(`https://nominatim.openstreetmap.org/search?format=json&limit=6&countrycodes=us&q=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json' } });
      if (!got.length) { box.innerHTML = '<p class="muted">Nothing found. Try adding the town and state.</p>'; return; }
      box.innerHTML = `<ul class="wxs-found">${got.map((x) => {
        const name = (x.name || x.display_name.split(',')[0]).slice(0, 60);
        const place = x.display_name.split(',').slice(1, 4).join(',').trim();
        return `<li><b>${esc(name)}</b><br><span class="muted">${esc(place)}</span><br><button type="button" class="btn" data-wxt-add="${esc(JSON.stringify({ name, lat: Number(x.lat), lon: Number(x.lon) }))}">Add</button></li>`;
      }).join('')}</ul>`;
    } catch { box.innerHTML = '<p class="muted">Couldn’t search right now.</p>'; }
  });

  window.BDWxTravel = { shell, fill, _test: { samples, conditions, drive, townNear } };
})();

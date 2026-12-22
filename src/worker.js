// Barnaba Daily Worker: a small JSON API. Static files (the app) are served from public/.
// Keep handlers light: the free plan allows 10 ms of CPU per request.
import { ALERT_DEFAULTS, alertSettings, runCron, runPart } from './live.js';
import { sendPush } from './push.js';
import { makeReader } from './reader.js';
import { handleEmail } from './newsletters.js';
import { getPlace, nameForPoint, searchPlaces, setPlace } from './weather.js';
import { sportsProxy } from './sports.js';
import { marketsProxy } from './markets.js';
import {
  COVERAGE, FACTORS, coverageBoost, coverageLabel, coverageOf, festivals, getCalendar, getNewsWeights, getWeights, opportunities, setCalendar,
  setFestival, setNewsWeights, setWeights, tradeDesk,
} from './trade.js';

const TABS = ['sports', 'markets', 'trade', 'local', 'film', 'tech', 'world'];
// Boxes for special sections inside a tab. Research comes out less often, so it looks back a month.
const RESEARCH_LINKS = [
  ['IWSR', 'https://www.theiwsr.com/insight/'], ['NIQ', 'https://nielseniq.com/global/en/insights/'],
  ['NBWA BPI', 'https://nbwa.org/resources/beer-purchasers-index/'],
  ['BA stats', 'https://www.brewersassociation.org/statistics-and-data/national-beer-stats/'],
  ['Circana', 'https://www.circana.com/'], ['CGA', 'https://cgastrategy.com/'], ['DISCUS', 'https://www.distilledspirits.org/'],
  ['Beer Institute', 'https://www.beerinstitute.org/'], ['TTB', 'https://www.ttb.gov/'], ['Gallup', 'https://news.gallup.com/'],
];
const BOXES = {
  trade: [
    { section: 'openings', title: 'New Openings · MD, DC, DE' },
    { section: 'research', title: 'Data & Research', days: 45, links: RESEARCH_LINKS },
  ],
  tech: [{ section: 'ai', title: 'AI' }],
  film: [{ section: 'streaming', title: 'Streaming Business' }],
  // "front" is how many of the box's stories also show on the Front Page (3 if not given).
  sports: [{ section: 'intel', title: 'Sports Intelligence', front: 2 }, { section: 'business', title: 'Sports Business', front: 2 }],
  local: [{ section: 'civic', title: 'County Government · Anne Arundel', days: 14, front: 2 }, { section: 'schools', title: 'Schools · AACPS & Benfield', days: 30, front: 2 }, { section: 'bay', title: 'The Bay & Outdoors', front: 1 }],
};
const BOX_SECTIONS = Object.values(BOXES).flat().map((b) => b.section);
const COLS = 'id, url, title, summary, source, image, tab, section, reason, is_top, priority, watch, tags, published_at, fetched_at';
const DAY = 86400;

// ---- Learning from taps (Phase 3) ----
// A save or share says more than an open. Every score fades by half every 15 days, so a month-old habit counts
// for a quarter and the feed keeps up with what you read now.
const WEIGHTS = { open: 1, save: 3, share: 3 };
const HALF_LIFE = 15 * DAY;
const TOP_EVERY = 10; // every 10th slot is a top story, whatever the scores say
const OFF_TOPIC = 'off-topic';
const WATCH_KINDS = ['nfl', 'mlb', 'soccer', 'holding', 'us_index', 'intl_index', 'supplier', 'distributor', 'competitor'];
const TAG_LABELS = {
  ravens: 'the Ravens', orioles: 'the Orioles', usmnt: 'the USMNT', nfl: 'the NFL', mlb: 'MLB', nba: 'the NBA', nhl: 'the NHL',
  ai: 'AI', tv: 'TV', 'n/a beer': 'N/A beer', 'rtd & seltzer': 'RTDs & seltzer', 'm&a': 'mergers & deals',
  'fed & rates': 'the Fed & rates', 'etfs & investing': 'ETFs & investing', 'maryland & dc': 'Maryland & DC',
  'white house': 'the White House', congress: 'Congress', apple: 'Apple',
};
const tagLabel = (t) => TAG_LABELS[t] || t;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await route(request, env, url, ctx);
    } catch (err) {
      console.error(err);
      return json({ error: 'server_error' }, 500);
    }
  },
  // The one cron trigger (every 5 minutes): live scores, lines, prices, line-move alerts, and starting the GitHub jobs.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env, event.scheduledTime));
  },
  // Newsletters forwarded by Cloudflare Email Routing (switched on later; see src/newsletters.js).
  async email(message, env) {
    await handleEmail(message, env);
  },
};

const PUSH_HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
const LIVE_PARTS = ['nfl', 'other', 'markets', 'weather'];

async function route(request, env, url, ctx) {
  const path = url.pathname;
  const method = request.method;

  if (path === '/api/feed' && method === 'GET') {
    const tab = url.searchParams.get('tab') || 'front';
    if (tab === 'front') return json(await frontPage(env), 200, 60);
    if (!TABS.includes(tab)) return json({ error: 'unknown_tab' }, 400);
    return json(await tabPage(env, tab), 200, 60);
  }

  // The Trade: opportunities, and the settings for the opportunity score and the commercial calendar.
  if (path === '/api/trade/opps' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT kind, key FROM mutes').all();
    return json(await opportunities(env, new Set(results.map((r) => `${r.kind}:${r.key}`))), 200, 60);
  }
  if (path === '/api/trade/events' && method === 'GET') return json(await festivals(env), 200, 60);
  if (path === '/api/trade/events' && method === 'POST') {
    const out = await setFestival(env, await body(request));
    return out ? json(out) : json({ error: 'bad_request' }, 400);
  }
  if (path === '/api/trade/settings' && method === 'GET') {
    const [weights, calendar, news] = await Promise.all([getWeights(env), getCalendar(env), getNewsWeights(env)]);
    return json({
      weights, factors: FACTORS.map(([key, label, w]) => ({ key, label, default: w })), calendar,
      news, coverage: COVERAGE.map(([key, label, w]) => ({ key, label, default: w })),
    });
  }
  if (path === '/api/trade/settings' && method === 'POST') {
    const b = await body(request);
    const out = {};
    if (b.weights) { out.weights = await setWeights(env, b.weights); if (!out.weights) return json({ error: 'bad_weights' }, 400); }
    if (b.news) { out.news = await setNewsWeights(env, b.news); if (!out.news) return json({ error: 'bad_weights' }, 400); }
    if (b.calendar) { out.calendar = await setCalendar(env, b.calendar); if (!out.calendar) return json({ error: 'too_big' }, 400); }
    return json(out);
  }

  // Sports Desk → Betting: records against the spread, worked out twice a day by the trends job (ingest/trends.py).
  // Passed through as stored, without parsing, to stay inside the CPU limit.
  if (path === '/api/sports/trends' && method === 'GET') {
    const lg = url.searchParams.get('league') || '';
    if (!['nfl', 'ncaaf', 'nba', 'ncaab', 'nhl', 'mlb'].includes(lg)) return json({ error: 'unknown_league' }, 400);
    const body = await env.CACHE.get(`trends:${lg}`);
    return new Response(body || '{}', { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'max-age=600' } });
  }
  // Weather → Air Quality: official air-quality forecasts for Mid-Atlantic areas, refreshed by the ingest job
  // from AirNow (ingest/airquality.py). Passed through as stored; the phone picks the nearest area.
  if (path === '/api/weather/air' && method === 'GET') {
    const body = await env.CACHE.get('air');
    return new Response(body || '{}', { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'max-age=900' } });
  }
  // Sports Desk → Betting: share of bets and money on each side, read hourly by the splits job (ingest/splits.py).
  if (path === '/api/sports/splits' && method === 'GET') {
    const body = await env.CACHE.get('splits');
    return new Response(body || '{}', { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'max-age=600' } });
  }
  // Film → Box Office, Release Calendar and Awards, built twice a day by the film job (ingest/film.py). Passed through as stored.
  if (path === '/api/film' && method === 'GET') {
    const body = await env.CACHE.get('film');
    return new Response(body || '{}', { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'max-age=600' } });
  }
  // Markets → My Holdings, Index Board, This Week and Earnings, built twice a day by the markets job
  // (ingest/markets.py). Passed through as stored. The ticker lookup's chart and search go to src/markets.js.
  if (path === '/api/markets' && method === 'GET') {
    const body = await env.CACHE.get('markets');
    return new Response(body || '{}', { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'max-age=600' } });
  }
  if (path.startsWith('/api/markets/') && method === 'GET') return (await marketsProxy(url)) || json({ error: 'not_found' }, 404);
  // Scores tab: ESPN scoreboards and box scores, passed through (see src/sports.js).
  if (path.startsWith('/api/sports/') && method === 'GET') return (await sportsProxy(url)) || json({ error: 'not_found' }, 404);

  if (path === '/api/live' && method === 'GET') {
    const [nfl, other, mk, weather, recent] = await Promise.all([
      ...LIVE_PARTS.map((p) => env.CACHE.get(`live:${p}`, 'json')),
      env.DB.prepare('SELECT title, body, at FROM alerts WHERE at > ? ORDER BY at DESC LIMIT 10').bind(now() - 2 * DAY).all(),
    ]);
    const games = [...((other && other.games) || []), ...((nfl && nfl.games) || [])];
    return json({
      games, markets: mk || null, weather: weather || null, moves: recent.results,
      updated: Math.max((nfl && nfl.updated) || 0, (other && other.updated) || 0, (mk && mk.updated) || 0) || null,
    }, 200, 60);
  }

  // A dry run of one part of the strip, for testing: fetches and returns it without saving or alerting.
  if (path === '/api/live/check' && method === 'GET') {
    const part = url.searchParams.get('part') || 'nfl';
    if (!LIVE_PARTS.includes(part)) return json({ error: 'bad_part' }, 400);
    return json(await runPart(env, part, { dryRun: true, debug: url.searchParams.has('debug') }));
  }

  if (path === '/api/weather/place' && method === 'GET') return json({ place: await getPlace(env) });

  if (path === '/api/weather/places' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
    if (q.length < 2) return json({ places: [] });
    return json({ places: await searchPlaces(q) }, 200, 3600);
  }

  // "Use my current location": the phone sends its position; we name the town and switch the weather to it.
  if (path === '/api/weather/locate' && method === 'POST') {
    const b = await body(request);
    const lat = Number(b.lat), lon = Number(b.lon);
    if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return json({ error: 'bad_place' }, 400);
    const place = await setPlace(env, { name: await nameForPoint(lat, lon), lat, lon });
    const weather = await runPart(env, 'weather');
    return json({ place, weather });
  }

  // Weather settings (walk times, school times, which activities show). Personal, so kept in D1, not in the code.
  if (path === '/api/weather/prefs' && method === 'GET') {
    const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'wx_prefs'").first();
    let prefs = null;
    try { prefs = r ? JSON.parse(r.value) : null; } catch { prefs = null; }
    return json({ prefs });
  }
  if (path === '/api/weather/prefs' && method === 'POST') {
    const b = await body(request);
    const s = JSON.stringify(b.prefs || {});
    if (s.length > 8000) return json({ error: 'too_big' }, 400);
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('wx_prefs', ?)").bind(s).run();
    return json({ prefs: b.prefs || {} });
  }
  // Drought: the US Drought Monitor's weekly county numbers. Its server doesn't allow calls from a web page,
  // so the Worker passes them through (no parsing; cached for 12 hours).
  if (path === '/api/weather/drought' && method === 'GET') {
    const fips = url.searchParams.get('fips') || '';
    if (!/^\d{5}$/.test(fips)) return json({ error: 'bad_fips' }, 400);
    const end = new Date(), start = new Date(Date.now() - 35 * 864e5);
    const d = (t) => `${t.getUTCMonth() + 1}/${t.getUTCDate()}/${t.getUTCFullYear()}`;
    const res = await fetch(`https://usdmdataservices.unl.edu/api/CountyStatistics/GetDroughtSeverityStatisticsByAreaPercent?aoi=${fips}&startdate=${d(start)}&enddate=${d(end)}&statisticsType=1`,
      { headers: { accept: 'application/json' }, cf: { cacheTtl: 43200, cacheEverything: true } });
    return new Response(res.ok ? res.body : '[]', { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=21600' } });
  }
  if (path === '/api/weather/place' && method === 'POST') {
    const place = await setPlace(env, await body(request));
    if (!place) return json({ error: 'bad_place' }, 400);
    const weather = await runPart(env, 'weather'); // refresh now, so the Front Page shows the new place
    return json({ place, weather });
  }

  if (path === '/api/push/key' && method === 'GET') return json({ key: env.VAPID_PUBLIC_KEY || null }, 200, 300);

  if (path === '/api/push/subscribe' && method === 'POST') {
    const b = await body(request);
    const sub = pushSub(b);
    if (!sub) return json({ error: 'bad_subscription' }, 400);
    await env.DB.prepare('INSERT OR REPLACE INTO push_subs (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)')
      .bind(sub.endpoint, sub.p256dh, sub.auth, now()).run();
    return json({ ok: true });
  }

  if (path === '/api/push/unsubscribe' && method === 'POST') {
    const b = await body(request);
    await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(String(b.endpoint || '')).run();
    return json({ ok: true });
  }

  if (path === '/api/push/test' && method === 'POST') {
    const b = await body(request);
    const sub = await env.DB.prepare('SELECT endpoint, p256dh, auth FROM push_subs WHERE endpoint = ?').bind(String(b.endpoint || '')).first();
    if (!sub) return json({ error: 'not_subscribed' }, 404);
    if (!env.VAPID_PRIVATE_KEY) return json({ error: 'no_keys' }, 503);
    const status = await sendPush(sub, {
      title: 'Barnaba Daily', body: 'Alerts are working. Line moves will show up here.', url: '/#settings', tag: 'test',
    }, env);
    return json({ ok: status < 300, status });
  }

  if (path === '/api/alerts/settings' && method === 'GET') {
    const [set, subs] = await Promise.all([
      alertSettings(env), env.DB.prepare('SELECT COUNT(*) AS n FROM push_subs').first(),
    ]);
    return json({ settings: set, phones: subs.n });
  }

  if (path === '/api/alerts/settings' && method === 'POST') {
    const b = await body(request);
    const cur = await alertSettings(env);
    const clamp = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
    const next = {
      spread: clamp(b.spread ?? cur.spread, 0.5, 10, ALERT_DEFAULTS.spread),
      total: clamp(b.total ?? cur.total, 0.5, 15, ALERT_DEFAULTS.total),
      keys: b.keys === undefined ? cur.keys : !!b.keys,
      nfl: ['all', 'teams', 'off'].includes(b.nfl) ? b.nfl : cur.nfl,
      mlb: b.mlb === undefined ? cur.mlb : !!b.mlb,
    };
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('alerts', ?)").bind(JSON.stringify(next)).run();
    return json({ settings: next });
  }

  if (path === '/api/event' && method === 'POST') return json(await logEvent(env, await body(request)));

  if (path === '/api/mute' && method === 'POST') {
    const m = muteKey(await body(request));
    if (!m) return json({ error: 'bad_mute' }, 400);
    await env.DB.batch([
      env.DB.prepare('INSERT OR REPLACE INTO mutes (kind, key, at) VALUES (?, ?, ?)').bind(m.kind, m.key, now()),
      env.DB.prepare('DELETE FROM scores WHERE kind = ? AND key = ?').bind(m.kind, m.key),
    ]);
    return json({ ok: true });
  }

  if (path === '/api/unmute' && method === 'POST') {
    const m = muteKey(await body(request));
    if (!m) return json({ error: 'bad_mute' }, 400);
    await env.DB.prepare('DELETE FROM mutes WHERE kind = ? AND key = ?').bind(m.kind, m.key).run();
    return json({ ok: true });
  }

  if (path === '/api/learning' && method === 'GET') return json(await learning(env));

  if (path === '/api/learning/reset' && method === 'POST') {
    await env.DB.batch([env.DB.prepare('DELETE FROM scores'), env.DB.prepare('DELETE FROM events')]);
    return json({ ok: true });
  }

  if (path === '/api/watchlists' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT kind, value FROM watchlists ORDER BY rowid').all();
    const lists = Object.fromEntries(WATCH_KINDS.map((k) => [k, []]));
    for (const r of results) if (lists[r.kind]) lists[r.kind].push(r.value);
    return json({ lists });
  }

  if (path === '/api/watchlists' && (method === 'POST' || method === 'DELETE')) {
    const b = await body(request);
    const kind = String(b.kind || '');
    const value = String(b.value || '').replace(/\s+/g, ' ').trim();
    if (!WATCH_KINDS.includes(kind) || !value || value.length > 60) return json({ error: 'bad_watchlist' }, 400);
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM watchlists WHERE kind = ? AND value = ?').bind(kind, value).run();
      return json({ ok: true });
    }
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM watchlists WHERE kind = ?').bind(kind).first();
    if (n >= 40) return json({ error: 'list_full' }, 400);
    await env.DB.prepare(
      'INSERT INTO watchlists (kind, value) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM watchlists WHERE kind = ? AND lower(value) = lower(?))'
    ).bind(kind, value, kind, value).run();
    return json({ ok: true });
  }

  if (path === '/api/briefing' && method === 'GET') {
    const date = url.searchParams.get('date');
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: 'bad_date' }, 400);
    const briefing = await env.CACHE.get(date ? `briefing:${date}` : 'briefing:latest', 'json');
    if (!briefing) return json({ error: 'no_briefing' }, 404);
    return json(briefing, 200, 300);
  }

  if (path === '/api/saved' && method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT story_id AS id, url, title, summary, source, image, tab, published_at, saved_at FROM saves ORDER BY saved_at DESC LIMIT 200'
    ).all();
    return json({ stories: results });
  }

  if (path === '/api/saved' && method === 'POST') {
    const s = await request.json();
    if (!s || !s.id || !s.url || !s.title || !/^https?:\/\//.test(s.url)) return json({ error: 'bad_story' }, 400);
    await env.DB.prepare(
      `INSERT INTO saves (story_id, url, title, summary, source, image, tab, published_at, saved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(story_id) DO NOTHING`
    ).bind(
      String(s.id).slice(0, 64), s.url.slice(0, 2000), String(s.title).slice(0, 500),
      s.summary ? String(s.summary).slice(0, 1000) : null, s.source ? String(s.source).slice(0, 200) : null,
      s.image && /^https?:\/\//.test(s.image) ? s.image.slice(0, 2000) : null,
      s.tab ? String(s.tab).slice(0, 20) : null, Number(s.published_at) || null, Math.floor(Date.now() / 1000)
    ).run();
    // Make the offline copy in the background, so saving stays instant.
    if (ctx) ctx.waitUntil(fillReader(env, String(s.id).slice(0, 64)).catch(() => {}));
    return json({ ok: true });
  }

  // A saved story's offline copy (made now if it isn't ready yet). Only saved stories have one.
  const rd = path.match(/^\/api\/reader\/([\w-]{1,64})$/);
  if (rd && method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT story_id AS id, url, title, summary, source, image, tab, published_at, reader FROM saves WHERE story_id = ?'
    ).bind(rd[1]).first();
    if (!row) return json({ error: 'not_saved' }, 404);
    let reader = row.reader ? JSON.parse(row.reader) : null;
    if (!reader) reader = await fillReader(env, rd[1], row.url);
    delete row.reader;
    return json({ ...row, reader });
  }

  const del = path.match(/^\/api\/saved\/([\w-]{1,64})$/);
  if (del && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM saves WHERE story_id = ?').bind(del[1]).run();
    return json({ ok: true });
  }

  return json({ error: 'not_found' }, 404);
}

// Front Page: a sports lead, four secondary stories (Film, Tech, Markets, Trade), then desk sections in tab order.
async function frontPage(env) {
  const since = now() - 2 * DAY;
  const eventsP = upcomingEvents(env, 7, 6);
  const [res, ...profRes] = await env.DB.batch([
    env.DB.prepare(`SELECT ${COLS} FROM stories WHERE published_at > ? ORDER BY published_at DESC LIMIT 600`).bind(since),
    ...profileQueries(env),
  ]);
  const results = res.results;
  const profile = makeProfile(profRes);

  const used = new Set();
  const ranked = rank(results, profile);
  const newest = [...ranked].sort((a, b) => b.published_at - a.published_at);
  const take = (pred, n, list = ranked) => {
    const out = [];
    for (const s of list) {
      if (out.length >= n) break;
      if (!used.has(s.id) && pred(s)) { used.add(s.id); out.push(s); }
    }
    return out;
  };

  // The lead is a sports story: your teams (Ravens, Orioles, USMNT) first, ideally recent and with a photo.
  const fresh = now() - 12 * 3600;
  const day = now() - DAY;
  const main = (t) => (s) => s.tab === t && !s.section;
  const team = (s) => main('sports')(s) && s.watch && s.published_at > day;
  const lead =
    take((s) => team(s) && s.image, 1)[0] ||
    take(team, 1)[0] ||
    take((s) => main('sports')(s) && s.image && s.published_at > fresh, 1)[0] ||
    take((s) => main('sports')(s) && s.published_at > fresh, 1)[0] ||
    take(main('sports'), 1)[0] ||
    take((s) => ['film', 'tech', 'markets'].includes(s.tab) && !s.section && s.image, 1)[0] || null;

  const secondary = [];
  for (const t of ['film', 'tech', 'markets', 'trade']) {
    const s = take((x) => x.tab === t && !x.section, 1)[0];
    if (s) secondary.push(s);
  }
  if (secondary.length % 2) used.delete(secondary.pop().id); // keep the two-column grid even

  // A top-story slot: the newest top story in that desk (or simply its newest story), picked whatever the scores say.
  const topSlot = (pred) => {
    const s = take((x) => pred(x) && x.is_top && x.published_at > now() - 12 * 3600, 1, newest)[0] || take(pred, 1, newest)[0];
    return s ? [{ ...s, why: TOP_WHY }] : [];
  };
  const section = (tab, title, n, withTop) => {
    const pred = (s) => s.tab === tab && !s.section;
    const stories = take(pred, withTop ? n - 1 : n);
    if (withTop) stories.push(...topSlot(pred));
    return {
      tab, title, stories,
      boxes: (BOXES[tab] || []).filter((b) => b.front !== 0)
        .map((b) => ({ title: b.title, stories: take((s) => s.tab === tab && s.section === b.section, b.front ?? 3) })),
    };
  };
  // Desk order matches the tab bar; Nation & World sits at the bottom. Three of the desks keep a top-story slot,
  // so about one story in ten on the page is there regardless of your taps.
  const sections = [
    section('local', 'Local · Severna Park & Maryland', 3),
    section('sports', 'Sports Desk', 4, true),
    section('film', 'Film', 3),
    section('tech', 'Tech', 3),
    section('markets', 'Markets', 3, true),
    section('trade', 'The Trade', 3),
    section('world', 'Nation & World', 3, true),
  ];
  // Newsletters (once the subscription slot is switched on): headlines that link out.
  const letters = take((s) => s.tab === 'newsletters', 5);
  if (letters.length) sections.push({ tab: 'newsletters', title: 'From Your Newsletters', stories: letters, boxes: [] });

  return { lead, secondary, sections, events: await eventsP, updated: latest(results), fetched: lastFetch(results) };
}

async function tabPage(env, tab) {
  const since = now() - 7 * DAY; // watchlist searches look back a week
  const eventsP = tab === 'local' ? upcomingEvents(env, 14, 24) : null;
  const civicP = tab === 'local' ? civicItems(env) : null;
  const defs = BOXES[tab] || [];
  const cols = tab === 'trade' ? `${COLS}, cov` : COLS; // the Trade tab is weighted by coverage area too
  const queries = [
    env.DB.prepare(`SELECT ${cols} FROM stories WHERE tab = ? AND section IS NULL AND published_at > ? ORDER BY published_at DESC LIMIT 100`)
      .bind(tab, since),
    ...defs.map((b) => env.DB.prepare(
      `SELECT ${cols} FROM stories WHERE tab = ? AND section = ? AND published_at > ? ORDER BY published_at DESC LIMIT 12`
    ).bind(tab, b.section, now() - (b.days || 7) * DAY)),
  ];
  const [mainRes, ...rest] = await env.DB.batch([...queries, ...profileQueries(env)]);
  const boxRes = rest.slice(0, defs.length);
  const profile = makeProfile(rest.slice(defs.length));
  const results = mainRes.results;
  const adj = tab === 'trade' ? newsWeighting(await getNewsWeights(env)) : null;
  const main = rank(results, profile, adj);
  const boxes = defs.map((b, i) => ({ title: b.title, links: b.links || null, stories: rank(boxRes[i].results, profile, adj) }));
  const deskP = tab === 'trade' ? tradeDesk(env, profile.mutes).catch((err) => { console.error('desk', err); return null; }) : null;
  // Lead: a story about your teams (with a photo if there is one), else the first story with a photo.
  const day = now() - DAY;
  const team = (s) => s.watch && s.published_at > day;
  const pick = [(s) => team(s) && s.image, team, (s) => s.image].map((f) => main.findIndex(f)).find((i) => i >= 0);
  const leadIdx = pick ?? 0;
  const lead = main.length ? main.splice(leadIdx, 1)[0] : null;
  const list = withTopSlots(main);
  const n = Math.min(4, list.length) & ~1; // even, for the two-column grid
  return {
    lead, secondary: list.slice(0, n), stories: list.slice(n, 50), boxes, ...(eventsP ? { events: await eventsP } : {}),
    ...(deskP ? { desk: await deskP } : {}),
    ...(civicP ? { civic: await civicP } : {}),
    updated: latest(results), fetched: lastFetch(results),
  };
}

// Upcoming local events (see ingest/events.py), soonest first. Library programs are capped so they don't crowd
// out everything else. Today's all-day events and anything that started in the last two hours still show.
async function upcomingEvents(env, days, n) {
  try {
    const t = now();
    const { results } = await env.DB.prepare(
      'SELECT title, url, start_at, end_at, all_day, venue, town, source, near FROM local_events '
      + 'WHERE (start_at > ? OR (all_day = 1 AND start_at > ?)) AND start_at < ? ORDER BY start_at, near DESC LIMIT 200'
    ).bind(t - 2 * 3600, t - 20 * 3600, t + days * DAY).all();
    const out = [];
    let lib = 0;
    for (const e of results) {
      if (out.length >= n) break;
      const isLib = /Library/.test(e.source || '');
      if (isLib && lib >= Math.ceil(n / 4)) continue;
      if (isLib) lib++;
      out.push(e);
    }
    return out;
  } catch (err) {
    console.error('events', err); // the table arrives with its migration
    return [];
  }
}

// Anne Arundel County government (see ingest/civic.py): the next public meetings, and the bills before the Council,
// soonest hearing first.
async function civicItems(env) {
  try {
    const t = now();
    const [m, b] = await env.DB.batch([
      env.DB.prepare("SELECT title, url, at, all_day, detail FROM civic_items WHERE kind = 'meeting' AND at > ? ORDER BY at LIMIT 8")
        .bind(t - 3 * 3600),
      // Coming hearings soonest first, then the rest newest hearing first.
      env.DB.prepare("SELECT title, url, at, status FROM civic_items WHERE kind = 'bill' "
        + 'ORDER BY COALESCE(at, 0) <= ?1, CASE WHEN at > ?1 THEN at ELSE -COALESCE(at, 0) END, title LIMIT 40').bind(t),
    ]);
    return { meetings: m.results, bills: b.results };
  } catch (err) {
    console.error('civic', err); // the table arrives with its migration
    return { meetings: [], bills: [] };
  }
}

// ---------------------------------------------------------------- ranking
const TOP_WHY = 'A top story right now. Some slots are kept for these, whatever you tap.';

function profileQueries(env) {
  return [env.DB.prepare('SELECT kind, key, score, updated_at FROM scores'), env.DB.prepare('SELECT kind, key FROM mutes')];
}

function makeProfile([scoreRes, muteRes]) {
  const scores = new Map();
  const t = now();
  for (const r of scoreRes.results) scores.set(`${r.kind}:${r.key}`, decay(r.score, t - r.updated_at));
  return { scores, mutes: new Set(muteRes.results.map((r) => `${r.kind}:${r.key}`)) };
}

function decay(score, seconds) {
  return score * Math.pow(0.5, Math.max(0, seconds) / HALF_LIFE);
}

const splitTags = (s) => (s.tags ? s.tags.split(',').filter(Boolean) : []);

// Each story's place = how new it is + how much you read its topics and outlet + your teams and priority sources.
// Six hours of age costs one point; your interests are worth up to 2.5 points; a fresh story about your teams, 3;
// a fresh priority-source story, 1.5. Muted outlets and off-topic stories are left out; muted topics sink to the bottom.
// The Trade tab's news weights: a story in a heavily weighted area (beer, 20%) moves up as if about nine hours newer;
// one in a light area (wine, 2%) moves down about seven hours.
function newsWeighting(weights) {
  const boost = coverageBoost(weights);
  return (s) => {
    const cov = coverageOf(s);
    const v = (boost(cov) - 1) * 3.75;
    return { v, why: v >= 0.7 ? `${coverageLabel(cov)} is near the top of your news weights.` : null };
  };
}

function rank(rows, profile, adj = null) {
  const t = now();
  const out = [];
  for (const s of rows) {
    const tags = splitTags(s);
    if (tags.includes(OFF_TOPIC) || (s.source && profile.mutes.has(`outlet:${s.source}`))) continue;
    const fresh = t - s.published_at < DAY;
    const outlet = (s.source && profile.scores.get(`outlet:${s.source}`)) || 0;
    let bestTag = null, bestTagScore = 0, tagSum = 0;
    for (const tag of tags) {
      const v = profile.scores.get(`tag:${tag}`) || 0;
      tagSum += v;
      if (v > bestTagScore) { bestTag = tag; bestTagScore = v; }
    }
    const mutedTag = tags.find((tag) => profile.mutes.has(`tag:${tag}`));
    const interest = 2.5 * Math.tanh((outlet + tagSum) / 6);
    const team = s.watch && fresh ? 3 : 0;
    const pri = s.priority && fresh ? 1.5 : 0;
    const extra = adj ? adj(s) : null;
    const value = -(t - s.published_at) / 3600 / 6 + interest + team + pri + (mutedTag ? -20 : 0) + (extra ? extra.v : 0);

    let why;
    if (mutedTag) why = `You asked for fewer stories about ${tagLabel(mutedTag)}.`;
    else if (team && s.reason) why = s.reason;
    else if (interest >= 0.6 && outlet >= bestTagScore && s.source) why = `You often read ${s.source}.`;
    else if (interest >= 0.6 && bestTag) why = `You often read about ${tagLabel(bestTag)}.`;
    else if (s.reason) why = s.reason;
    else if (extra && extra.why) why = extra.why;
    else if (s.is_top) why = 'A top story today.';
    else why = s.source ? `One of the newest stories, from ${s.source}.` : 'One of the newest stories.';
    out.push({ ...s, why, _v: value });
  }
  out.sort((a, b) => b._v - a._v);
  for (const s of out) delete s._v;
  return out;
}

// Every 10th place goes to the newest top story not shown yet (or the newest story), whatever the scores say.
function withTopSlots(list) {
  const rest = [...list];
  const out = [];
  while (rest.length) {
    if ((out.length + 1) % TOP_EVERY === 0) {
      let best = -1;
      for (let i = 0; i < rest.length; i++) {
        const s = rest[i];
        const better = best < 0 || (s.is_top && !rest[best].is_top) ||
          (!!s.is_top === !!rest[best].is_top && s.published_at > rest[best].published_at);
        if (better) best = i;
      }
      out.push({ ...rest.splice(best, 1)[0], why: TOP_WHY });
    } else out.push(rest.shift());
  }
  return out;
}

// ---------------------------------------------------------------- taps and mutes
async function body(request) {
  try { return (await request.json()) || {}; } catch { return {}; }
}

async function fillReader(env, id, knownUrl) {
  const url = knownUrl || (await env.DB.prepare('SELECT url FROM saves WHERE story_id = ?').bind(id).first())?.url;
  if (!url) return null;
  const reader = await makeReader(url);
  await env.DB.prepare('UPDATE saves SET reader = ? WHERE story_id = ?').bind(JSON.stringify(reader), id).run();
  return reader;
}

function pushSub(b) {
  const endpoint = String(b.endpoint || '');
  const keys = b.keys || {};
  let host;
  try { host = new URL(endpoint).hostname; } catch { return null; }
  if (!endpoint.startsWith('https://') || !PUSH_HOSTS.test(host) || endpoint.length > 1000) return null;
  const ok = (k) => typeof k === 'string' && /^[\w-]{10,200}$/.test(k);
  if (!ok(keys.p256dh) || !ok(keys.auth)) return null;
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

function muteKey(b) {
  const kind = b.kind === 'outlet' || b.kind === 'tag' ? b.kind : null;
  const key = String(b.key || '').trim().slice(0, 200);
  return kind && key ? { kind, key } : null;
}

async function logEvent(env, b) {
  const kind = String(b.kind || '');
  const id = String(b.id || '').slice(0, 64);
  if (!WEIGHTS[kind] || !id) return { error: 'bad_event' };
  const [storyRes, seenRes] = await env.DB.batch([
    env.DB.prepare('SELECT source, tags FROM stories WHERE id = ?').bind(id),
    env.DB.prepare('SELECT 1 AS x FROM events WHERE story_id = ? AND kind = ? LIMIT 1').bind(id, kind),
  ]);
  if (seenRes.results.length) return { ok: true, repeat: true }; // the same tap twice counts once
  const story = storyRes.results[0] || {};
  const source = String(story.source || b.source || '').slice(0, 200) || null;
  const tags = splitTags({ tags: story.tags || (typeof b.tags === 'string' ? b.tags.slice(0, 200) : '') })
    .filter((x) => x !== OFF_TOPIC);
  const keys = [...(source ? [['outlet', source]] : []), ...tags.map((x) => ['tag', x])];
  const t = now();
  const stmts = [env.DB.prepare('INSERT INTO events (story_id, kind, outlet, tags, at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, kind, source, tags.join(',') || null, t)];
  if (keys.length) {
    const where = keys.map(() => '(kind = ? AND key = ?)').join(' OR ');
    const { results } = await env.DB.prepare(`SELECT kind, key, score, updated_at FROM scores WHERE ${where}`)
      .bind(...keys.flat()).all();
    const old = new Map(results.map((r) => [`${r.kind}:${r.key}`, decay(r.score, t - r.updated_at)]));
    for (const [k, key] of keys) {
      stmts.push(env.DB.prepare('INSERT OR REPLACE INTO scores (kind, key, score, updated_at) VALUES (?, ?, ?, ?)')
        .bind(k, key, (old.get(`${k}:${key}`) || 0) + WEIGHTS[kind], t));
    }
  }
  if (Math.random() < 0.02) { // now and then, forget taps older than four months
    stmts.push(env.DB.prepare('DELETE FROM events WHERE at < ?').bind(t - 120 * DAY));
    stmts.push(env.DB.prepare('DELETE FROM scores WHERE updated_at < ?').bind(t - 120 * DAY)); // faded to almost nothing
  }
  await env.DB.batch(stmts);
  return { ok: true };
}

async function learning(env) {
  const [scoreRes, muteRes, countRes] = await env.DB.batch([
    ...profileQueries(env),
    env.DB.prepare('SELECT COUNT(*) AS n FROM events WHERE at > ?').bind(now() - 30 * DAY),
  ]);
  const t = now();
  const all = scoreRes.results.map((r) => ({ kind: r.kind, key: r.key, score: decay(r.score, t - r.updated_at) }))
    .filter((r) => r.score >= 0.5).sort((a, b) => b.score - a.score);
  const pick = (k) => all.filter((r) => r.kind === k).slice(0, 8)
    .map((r) => ({ key: r.key, label: k === 'tag' ? tagLabel(r.key) : r.key, score: Math.round(r.score * 10) / 10 }));
  return {
    topics: pick('tag'), outlets: pick('outlet'), taps30: countRes.results[0].n,
    mutes: muteRes.results.map((r) => ({ kind: r.kind, key: r.key, label: r.kind === 'tag' ? tagLabel(r.key) : r.key })),
  };
}

function latest(rows) {
  return rows.reduce((m, s) => Math.max(m, s.published_at || 0), 0) || null;
}

// When the newest headlines were pulled in (the ingest job's last run that found new stories).
function lastFetch(rows) {
  return rows.reduce((m, s) => Math.max(m, s.fetched_at || 0), 0) || null;
}

function now() {
  return Math.floor(Date.now() / 1000);
}

function json(data, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
    },
  });
}

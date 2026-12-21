// Live data (Phase 4): the box-score strip (scores, lines, index levels, prices) and line-move alerts.
// The Worker's one cron trigger runs every 5 minutes and does one job per run, so each run stays small:
//   :00, :15, :30, :45  NFL scores and lines (and line-move alerts)
//   :05, :20, :35, :50  your other teams (MLB, soccer) and MLB lines
//   :10, :25, :40, :55  index levels, futures and your holdings (and the weather at :10 and :40)
// It also starts the GitHub jobs (news every 30 minutes, the briefing at 5:30 AM, openings at 3:40 AM, markets at
// 6:25 AM and 4:40 PM) on time.
import { pushAll } from './push.js';
import { getWeather } from './weather.js';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports';
const UA = { 'user-agent': 'BarnabaDaily/1.0 (personal news app)' };
const REPO = 'EutawGM2/barnaba-daily';
const DAY = 86400;
const SOCCER_LEAGUES = ['usa.1', 'fifa.friendly', 'concacaf.nations.league', 'concacaf.gold', 'fifa.world', 'fifa.worldq.concacaf'];
const TEAM_ALIASES = { usmnt: ['united states', 'usa', 'usmnt'] };
const ODDS_SPORT = { nfl: 'americanfootball_nfl', mlb: 'baseball_mlb' };
const ODDS_BOOKS = 'draftkings,fanduel,betmgm,williamhill_us,espnbet,betrivers,fanatics,bovada'; // 10 or fewer = 1 region's cost
const INDEXES = {
  'S&P 500': '^GSPC', 'Dow Jones': '^DJI', 'Nasdaq Composite': '^IXIC', 'Nasdaq': '^IXIC', 'NYSE Composite': '^NYA',
  'Russell 2000': '^RUT', 'FTSE 100': '^FTSE', 'DAX': '^GDAXI', 'Nikkei 225': '^N225', 'Hang Seng': '^HSI',
  'CAC 40': '^FCHI', 'Euro Stoxx 50': '^STOXX50E', 'TSX': '^GSPTSE', 'Shanghai Composite': '000001.SS', 'VIX': '^VIX',
};
const FUTURES = [['S&P fut.', 'ES=F'], ['Dow fut.', 'YM=F'], ['Nasdaq fut.', 'NQ=F']];
// The rest of the Markets → Index Board (not shown in the strip): rates, oil, gold, the dollar, the VIX and bitcoin.
const EXTRAS = [['10-Yr Treasury', '^TNX'], ['VIX', '^VIX'], ['Crude Oil', 'CL=F'], ['Gold', 'GC=F'], ['US Dollar', 'DX-Y.NYB'], ['Bitcoin', 'BTC-USD']];
// Markets → Index Board's sector heatmap: today's move for the 11 S&P 500 sector funds, plus SPY to compare.
// (The week, month, YTD and year views come from the markets job, ingest/markets.py, which has the names too.)
const SECTORS = ['XLK', 'XLC', 'XLY', 'XLP', 'XLF', 'XLV', 'XLI', 'XLE', 'XLB', 'XLU', 'XLRE', 'SPY'];
export const ALERT_DEFAULTS = { spread: 1.5, total: 2, keys: true, nfl: 'all', mlb: true };

const now = () => Math.floor(Date.now() / 1000);

// ---------------------------------------------------------------- cron
export async function runCron(env, scheduledTime) {
  const d = new Date(scheduledTime || Date.now());
  const slot = Math.floor(d.getUTCMinutes() / 5) % 3;
  const jobs = [dispatchJobs(env, d)];
  if (slot === 0) jobs.push(runPart(env, 'nfl'));
  if (slot === 1) jobs.push(runPart(env, 'other'));
  if (slot === 2) jobs.push(runPart(env, 'markets'));
  if (slot === 2 && d.getUTCMinutes() % 30 === 10) jobs.push(runPart(env, 'weather'));
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === 'rejected') console.log('cron job failed', r.reason && r.reason.stack);
}

// Fetches one part of the strip, saves it if it changed, and (for sports) checks the lines.
export async function runPart(env, part, { dryRun = false, debug = false } = {}) {
  let data;
  if (part === 'weather') data = await getWeather(env);
  else {
    const w = await watchlists(env);
    data = part === 'markets' ? await markets(env, w) : await sports(env, part, w, debug);
  }
  data.updated = now();
  let alerts = null;
  if ((part === 'nfl' || part === 'other') && !dryRun) alerts = await checkLines(env, data.games);
  if (!dryRun) {
    const { raw, ...save } = data;
    const old = await env.CACHE.get(`live:${part}`);
    const stripOld = old ? JSON.parse(old) : null;
    // Only write when something changed (the free plan allows 1,000 writes a day).
    if (!stripOld || JSON.stringify({ ...stripOld, updated: 0 }) !== JSON.stringify({ ...save, updated: 0 })) {
      await env.CACHE.put(`live:${part}`, JSON.stringify(save));
    }
  }
  return { ...data, ...(alerts ? { lineCheck: alerts } : {}) };
}

async function watchlists(env) {
  const { results } = await env.DB.prepare('SELECT kind, value FROM watchlists').all();
  const w = {};
  for (const r of results) (w[r.kind] = w[r.kind] || []).push(r.value);
  return w;
}

async function getJson(url) {
  const res = await fetch(url, { headers: UA, cf: { cacheTtl: 60 } });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
  return res.json();
}

// ---------------------------------------------------------------- sports
function teamMatcher(names) {
  const want = new Set();
  for (const n of names) {
    const k = n.toLowerCase().trim();
    want.add(k);
    for (const a of TEAM_ALIASES[k] || []) want.add(a);
  }
  return (t) => !!t && [t.displayName, t.shortDisplayName, t.name, t.location, t.abbreviation]
    .some((x) => x && want.has(String(x).toLowerCase()));
}

export function num(x) {
  if (x === null || x === undefined || x === '') return null;
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  const s = String(x).trim().toLowerCase();
  if (s === 'pk' || s === 'even' || s === 'ev' || s === 'pick') return 0;
  const m = s.match(/[-+]?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

// The home team's spread (negative = home team favored), from ESPN's odds block.
function homeSpread(o, homeAbbr) {
  const close = num(o.pointSpread?.home?.close?.line);
  if (close !== null) return close;
  const det = String(o.details || '').trim();
  if (/^(even|pk|pick)/i.test(det)) return 0;
  const m = det.match(/^(\S+)\s+([-+]?\d+(?:\.\d+)?)$/);
  if (m) return m[1] === homeAbbr ? parseFloat(m[2]) : -parseFloat(m[2]);
  return null;
}

export function parseEvent(e, league, isTeam) {
  const c = e.competitions && e.competitions[0];
  if (!c) return null;
  const home = c.competitors.find((x) => x.homeAway === 'home');
  const away = c.competitors.find((x) => x.homeAway === 'away');
  if (!home || !away) return null;
  const st = (e.status && e.status.type) || {};
  const hex = (c) => (/^[0-9a-f]{6}$/i.test(c || '') ? `#${c}` : null);
  const side = (x) => ({ abbr: x.team.abbreviation, name: x.team.displayName, short: x.team.shortDisplayName || x.team.name,
    score: x.score ?? null, color: hex(x.team.color), alt: hex(x.team.alternateColor) });
  const g = {
    id: `${league}:${e.id}`, espn: e.id, league, name: e.shortName || `${away.team.abbreviation} @ ${home.team.abbreviation}`,
    start: Math.floor(Date.parse(e.date) / 1000), state: st.state || 'pre', detail: st.shortDetail || '',
    home: side(home), away: side(away), team: !!(isTeam(home.team) || isTeam(away.team)),
  };
  const o = c.odds && c.odds[0];
  if (o) {
    g.spread = homeSpread(o, home.team.abbreviation);
    g.total = num(o.total?.over?.close?.line) ?? num(o.overUnder);
    g.openSpread = num(o.pointSpread?.home?.open?.line);
    g.openTotal = num(o.total?.over?.open?.line);
    g.book = o.provider?.name || null;
  }
  return g;
}

async function sports(env, part, w, debug) {
  const isTeam = teamMatcher([...(w.nfl || []), ...(w.mlb || []), ...(w.soccer || [])]);
  const boards = [];
  if (part === 'nfl') boards.push(['nfl', `${ESPN}/football/nfl/scoreboard`]);
  else {
    if ((w.mlb || []).length) boards.push(['mlb', `${ESPN}/baseball/mlb/scoreboard`]);
    if ((w.soccer || []).length) for (const l of SOCCER_LEAGUES) boards.push(['soccer', `${ESPN}/soccer/${l}/scoreboard`]);
  }
  const games = [];
  const errors = [];
  let raw = null;
  const got = await Promise.allSettled(boards.map(([, url]) => getJson(url)));
  got.forEach((r, i) => {
    const [league] = boards[i];
    if (r.status === 'rejected') { errors.push(`${league}: ${r.reason && r.reason.message}`); return; }
    for (const e of r.value.events || []) {
      const g = parseEvent(e, league, isTeam);
      // NFL: the whole week. Other sports: only your teams' games. Nothing older than 3 days.
      if (g && (league === 'nfl' || g.team) && g.start > now() - 3 * DAY && g.start < now() + 8 * DAY) games.push(g);
      if (debug && !raw && e.status?.type?.state === 'pre' && e.competitions?.[0]?.odds) raw = e.competitions[0].odds[0];
    }
  });
  games.sort((a, b) => (b.team - a.team) || (a.start - b.start));
  return { games, errors, ...(debug ? { raw } : {}) };
}

// ---------------------------------------------------------------- markets
async function markets(env, w) {
  const idx = [...(w.us_index || []), ...(w.intl_index || [])]
    .map((n) => [n, INDEXES[n] || (/^[\^A-Z0-9.=-]{1,12}$/.test(n) ? n : null)]).filter(([, s]) => s);
  const holds = (w.holding || []).map((t) => [t.toUpperCase(), t.toUpperCase()]);
  const all = [...idx, ...FUTURES, ...holds];
  const errors = [];
  const quotes = {};
  // 15-minute prices over the latest session, for the little chart line under each quote. The board's extras
  // go in a second call, so the strip's call stays inside Yahoo's 20-symbol limit.
  const extras = EXTRAS.filter(([, s]) => !all.some(([, t]) => t === s));
  const sect = SECTORS.map((s) => [s, s]);
  const calls = [all, extras, sect].filter((l) => l.length).map((l) => getJson(
    `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(l.map(([, s]) => s).join(','))}&range=1d&interval=15m`));
  for (const got of await Promise.allSettled(calls)) {
    if (got.status === 'rejected') { errors.push(`yahoo: ${got.reason && got.reason.message}`); continue; }
    const j = got.value;
    for (const r of j.spark?.result || []) {
      const resp = r.response?.[0];
      const m = resp?.meta;
      if (m && m.regularMarketPrice != null) {
        const prev = m.chartPreviousClose ?? m.previousClose;
        const closes = (resp.indicators?.quote?.[0]?.close || []).filter((x) => typeof x === 'number');
        const step = Math.max(1, Math.ceil(closes.length / 32));
        const spark = closes.filter((_, i) => i % step === 0 || i === closes.length - 1).map((x) => Math.round(x * 100) / 100);
        quotes[r.symbol] = { price: m.regularMarketPrice, prev, at: m.regularMarketTime, spark };
      }
    }
  }
  // Holdings fall back to Finnhub if Yahoo didn't answer.
  if (env.FINNHUB_API_KEY) {
    for (const [, s] of holds) {
      if (quotes[s]) continue;
      try {
        const q = await getJson(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(s)}&token=${env.FINNHUB_API_KEY}`);
        if (q && q.c) quotes[s] = { price: q.c, prev: q.pc, at: q.t };
      } catch (err) { errors.push(`finnhub ${s}: ${err.message}`); }
    }
  }
  const row = ([name, s], kind) => {
    const q = quotes[s];
    if (!q) return null;
    const change = q.prev ? q.price - q.prev : null;
    return { name, symbol: s, kind, price: q.price, change, pct: change !== null && q.prev ? (change / q.prev) * 100 : null, at: q.at,
      prev: q.prev ?? null, spark: q.spark && q.spark.length > 2 ? q.spark : null };
  };
  return {
    indexes: idx.map((x) => row(x, 'index')).filter(Boolean),
    futures: FUTURES.map((x) => row(x, 'future')).filter(Boolean),
    holdings: holds.map((x) => row(x, 'holding')).filter(Boolean),
    extras: EXTRAS.map((x) => row(x, 'extra')).filter(Boolean),
    // Just the day's move for the heatmap tiles (no little chart, to keep the saved copy small).
    sectors: sect.map((x) => row(x, 'sector')).filter(Boolean).map(({ symbol, price, pct, at }) => ({ symbol, price, pct, at })),
    errors,
  };
}

// ---------------------------------------------------------------- line-move alerts
export async function alertSettings(env) {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'alerts'").first();
  let s = {};
  try { s = r ? JSON.parse(r.value) : {}; } catch { s = {}; }
  return { ...ALERT_DEFAULTS, ...s };
}

const sideOf = (spread, k) => {
  const a = Math.abs(spread);
  return a > k ? 1 : a < k ? -1 : 0;
};

function fmtSpread(g, s) {
  if (s === null || s === undefined) return '—';
  if (s === 0) return 'Pick’em';
  return s < 0 ? `${g.home.abbr} ${s}` : `${g.away.abbr} -${s}`;
}

function kickoff(start) {
  return new Date(start * 1000).toLocaleString('en-US', {
    weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York',
  });
}

async function checkLines(env, games) {
  const set = await alertSettings(env);
  const t = now();
  const watch = games.filter((g) => g.state === 'pre' && g.start > t && g.start - t < DAY &&
    (g.spread !== null && g.spread !== undefined || g.total !== null && g.total !== undefined) &&
    ((g.league === 'nfl' && (set.nfl === 'all' || (set.nfl === 'teams' && g.team))) || (g.league === 'mlb' && set.mlb && g.team)));
  if (!watch.length) return { checked: 0 };

  const ids = watch.map((g) => g.id);
  const { results } = await env.DB.prepare(`SELECT * FROM lines WHERE game_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
  const rows = new Map(results.map((r) => [r.game_id, r]));
  const writes = [];
  const pending = [];

  for (const g of watch) {
    let r = rows.get(g.id);
    if (!r) {
      const os = g.openSpread ?? g.spread ?? null;
      const ot = g.openTotal ?? g.total ?? null;
      r = { game_id: g.id, open_spread: os, open_total: ot, alert_spread: os, alert_total: ot,
        sides: JSON.stringify(os === null ? {} : { 3: sideOf(os, 3), 7: sideOf(os, 7) }) };
      writes.push(env.DB.prepare(
        `INSERT OR IGNORE INTO lines (game_id, league, name, home, away, start_at, open_spread, open_total, spread, total,
          alert_spread, alert_total, sides, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(g.id, g.league, g.name, g.home.name, g.away.name, g.start, os, ot, g.spread ?? null, g.total ?? null, os, ot, r.sides, t));
    }
    const sides = JSON.parse(r.sides || '{}');
    const why = [];
    if (g.spread !== null && g.spread !== undefined && r.alert_spread !== null && Math.abs(g.spread - r.alert_spread) >= set.spread) why.push('spread');
    if (g.total !== null && g.total !== undefined && r.alert_total !== null && Math.abs(g.total - r.alert_total) >= set.total) why.push('total');
    const crossed = [];
    if (g.league === 'nfl' && set.keys && g.spread !== null && g.spread !== undefined) {
      for (const k of [3, 7]) {
        const cur = sideOf(g.spread, k);
        if (cur !== 0 && sides[k] && cur !== sides[k]) crossed.push(k);
        if (cur !== 0 && !sides[k]) sides[k] = cur;
      }
    }
    if (why.length || crossed.length) pending.push({ g, r, why, crossed, sides });
    writes.push(env.DB.prepare('UPDATE lines SET spread = ?, total = ?, updated_at = ? WHERE game_id = ?')
      .bind(g.spread ?? null, g.total ?? null, t, g.id));
  }

  let sent = 0;
  const notes = [];
  if (pending.length) {
    const odds = await confirmOdds(env, [...new Set(pending.map((p) => p.g.league))]);
    for (const p of pending) {
      const { g, r } = p;
      const book = odds.get(`${g.league}|${g.home.name}|${g.away.name}`);
      let checkNote = 'ESPN line, not double-checked';
      if (book) {
        // Keep only the moves the other sportsbooks agree with (half a point of leeway).
        p.why = p.why.filter((k) => k === 'spread'
          ? book.spread !== null && Math.abs(book.spread - r.alert_spread) >= set.spread - 0.5
          : book.total !== null && Math.abs(book.total - r.alert_total) >= set.total - 0.5);
        p.crossed = p.crossed.filter((k) => book.spread !== null && sideOf(book.spread, k) !== p.sides[k]);
        checkNote = `confirmed across ${book.books} sportsbooks`;
        if (!p.why.length && !p.crossed.length) { notes.push(`${g.name}: not confirmed yet`); continue; }
      } else if (odds.size === 0 && odds.reason) checkNote += ` (${odds.reason})`;

      const parts = [];
      if (p.crossed.length || p.why.includes('spread')) {
        parts.push(`Spread ${fmtSpread(g, g.spread)} (opened ${fmtSpread(g, r.open_spread)})` +
          (p.crossed.length ? `, crossed ${p.crossed.join(' and ')}` : ''));
      }
      if (p.why.includes('total')) parts.push(`Total ${g.total} (opened ${r.open_total})`);
      const msg = {
        title: `Line move · ${g.away.short} @ ${g.home.short}`,
        body: `${parts.join('. ')}. ${kickoff(g.start)}. ${checkNote[0].toUpperCase()}${checkNote.slice(1)}.`,
        url: '/#sports', tag: g.id,
      };
      const res = await pushAll(env, msg);
      sent += res.sent || 0;
      for (const k of p.crossed) p.sides[k] = sideOf(g.spread, k);
      writes.push(env.DB.prepare('INSERT INTO alerts (game_id, title, body, at) VALUES (?, ?, ?, ?)').bind(g.id, msg.title, msg.body, t));
      writes.push(env.DB.prepare('UPDATE lines SET alert_spread = ?, alert_total = ?, sides = ? WHERE game_id = ?').bind(
        p.crossed.length || p.why.includes('spread') ? g.spread : r.alert_spread,
        p.why.includes('total') ? g.total : r.alert_total, JSON.stringify(p.sides), g.id));
      notes.push(`${g.name}: alert sent (${parts.join('; ')})`);
    }
  }
  // Save which side of 3 and 7 new games started on.
  for (const g of watch) {
    if (!rows.has(g.id)) continue;
    const p = pending.find((x) => x.g.id === g.id);
    if (!p) {
      const r = rows.get(g.id);
      const sides = JSON.parse(r.sides || '{}');
      let changed = false;
      for (const k of [3, 7]) if (!sides[k] && g.spread != null && sideOf(g.spread, k)) { sides[k] = sideOf(g.spread, k); changed = true; }
      if (changed) writes.push(env.DB.prepare('UPDATE lines SET sides = ? WHERE game_id = ?').bind(JSON.stringify(sides), g.id));
    }
  }
  if (Math.random() < 0.05) {
    writes.push(env.DB.prepare('DELETE FROM lines WHERE start_at < ?').bind(t - 3 * DAY));
    writes.push(env.DB.prepare('DELETE FROM alerts WHERE at < ?').bind(t - 30 * DAY));
  }
  if (writes.length) await env.DB.batch(writes);
  return { checked: watch.length, pending: pending.length, sent, notes };
}

// The Odds API double-checks a move before we alert. About 15 credits a day at most.
async function confirmOdds(env, leagues) {
  const out = new Map();
  if (!env.ODDS_API_KEY) { out.reason = 'no Odds API key'; return out; }
  const budget = Number(env.ODDS_DAILY_BUDGET || 15);
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const key = `odds_used:${day}`;
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  let used = row ? Number(row.value) : 0;
  for (const league of leagues) {
    const sport = ODDS_SPORT[league];
    if (!sport) continue;
    if (used + 2 > budget) { out.reason = 'daily Odds API budget used up'; break; }
    try {
      const res = await fetch(`https://api.the-odds-api.com/v4/sports/${sport}/odds?apiKey=${env.ODDS_API_KEY}` +
        `&regions=us&markets=spreads,totals&oddsFormat=american&bookmakers=${ODDS_BOOKS}`);
      used += Number(res.headers.get('x-requests-last') || 2);
      if (!res.ok) { out.reason = `Odds API HTTP ${res.status}`; continue; }
      for (const ev of await res.json()) {
        const spreads = [], totals = [];
        for (const b of ev.bookmakers || []) {
          for (const m of b.markets || []) {
            if (m.key === 'spreads') {
              const h = (m.outcomes || []).find((o) => o.name === ev.home_team);
              if (h && typeof h.point === 'number') spreads.push(h.point);
            } else if (m.key === 'totals') {
              const o = (m.outcomes || []).find((x) => x.name === 'Over');
              if (o && typeof o.point === 'number') totals.push(o.point);
            }
          }
        }
        out.set(`${league}|${ev.home_team}|${ev.away_team}`, {
          spread: median(spreads), total: median(totals), books: (ev.bookmakers || []).length,
        });
      }
    } catch (err) {
      out.reason = `Odds API: ${err.message}`;
    }
  }
  await env.DB.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(key, String(used)).run();
  return out;
}

function median(a) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ---------------------------------------------------------------- starting the GitHub jobs on time
// GitHub's own schedules can run hours late, so the Worker starts the jobs itself when a token is set.
async function dispatchJobs(env, d) {
  if (!env.DISPATCH_TOKEN) return;
  const m = d.getUTCMinutes();
  const ny = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(d).map((p) => [p.type, Number(p.value)]));
  const files = [];
  if (m === 5 || m === 35) files.push('ingest.yml');
  if (ny.hour === 5 && (ny.minute === 30 || ny.minute === 45)) files.push('briefing.yml');
  if (ny.hour === 3 && ny.minute === 40) files.push('openings.yml');
  if ((ny.hour === 4 || ny.hour === 12) && ny.minute === 20) files.push('trends.yml');
  if ((ny.hour >= 9 || ny.hour === 0) && ny.minute === 50) files.push('splits.yml');
  if ((ny.hour === 6 || ny.hour === 17) && ny.minute === 10) files.push('film.yml');
  if ((ny.hour === 6 && ny.minute === 25) || (ny.hour === 16 && ny.minute === 40)) files.push('markets.yml');
  for (const f of files) {
    const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${f}/dispatches`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.DISPATCH_TOKEN}`, accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28', 'user-agent': 'barnaba-daily-worker', 'content-type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('dispatch_last', ?)")
      .bind(JSON.stringify({ file: f, status: res.status, at: now() })).run();
  }
}

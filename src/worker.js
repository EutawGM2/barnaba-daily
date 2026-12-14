// Barnaba Daily Worker: a small JSON API. Static files (the app) are served from public/.
// Keep handlers light: the free plan allows 10 ms of CPU per request.

const TABS = ['sports', 'film', 'tech', 'markets', 'trade', 'world'];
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
  film: [{ section: 'streaming', title: 'What’s Streaming' }],
};
const BOX_SECTIONS = Object.values(BOXES).flat().map((b) => b.section);
const COLS = 'id, url, title, summary, source, image, tab, section, reason, is_top, priority, watch, published_at';
const DAY = 86400;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await route(request, env, url);
    } catch (err) {
      console.error(err);
      return json({ error: 'server_error' }, 500);
    }
  },
};

async function route(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === '/api/feed' && method === 'GET') {
    const tab = url.searchParams.get('tab') || 'front';
    if (tab === 'front') return json(await frontPage(env), 200, 60);
    if (!TABS.includes(tab)) return json({ error: 'unknown_tab' }, 400);
    return json(await tabPage(env, tab), 200, 60);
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
    return json({ ok: true });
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
  const { results } = await env.DB.prepare(
    `SELECT ${COLS} FROM stories WHERE published_at > ? ORDER BY published_at DESC LIMIT 600`
  ).bind(since).all();

  const used = new Set();
  const ranked = priorityFirst(results);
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

  const section = (tab, title, n) => ({
    tab, title,
    stories: take((s) => s.tab === tab && !s.section, n),
    boxes: (BOXES[tab] || []).map((b) => ({ title: b.title, stories: take((s) => s.tab === tab && s.section === b.section, 3) })),
  });
  // Desk order matches the tab bar; Nation & World sits at the bottom.
  const sections = [
    section('sports', 'Sports Desk', 4),
    section('film', 'Film', 3),
    section('tech', 'Tech', 3),
    section('markets', 'Markets', 3),
    section('trade', 'The Trade', 3),
    section('world', 'Nation & World', 3),
  ];

  return { lead, secondary, sections, updated: latest(results) };
}

async function tabPage(env, tab) {
  const since = now() - 7 * DAY; // watchlist searches look back a week
  const defs = BOXES[tab] || [];
  const queries = [
    env.DB.prepare(`SELECT ${COLS} FROM stories WHERE tab = ? AND section IS NULL AND published_at > ? ORDER BY published_at DESC LIMIT 100`)
      .bind(tab, since),
    ...defs.map((b) => env.DB.prepare(
      `SELECT ${COLS} FROM stories WHERE tab = ? AND section = ? AND published_at > ? ORDER BY published_at DESC LIMIT 12`
    ).bind(tab, b.section, now() - (b.days || 7) * DAY)),
  ];
  const [mainRes, ...boxRes] = await env.DB.batch(queries);
  const results = mainRes.results;
  const main = priorityFirst(results);
  const boxes = defs.map((b, i) => ({ title: b.title, links: b.links || null, stories: priorityFirst(boxRes[i].results) }));
  // Lead: a story about your teams (with a photo if there is one), else the first story with a photo.
  const day = now() - DAY;
  const team = (s) => s.watch && s.published_at > day;
  const pick = [(s) => team(s) && s.image, team, (s) => s.image].map((f) => main.findIndex(f)).find((i) => i >= 0);
  const leadIdx = pick ?? 0;
  const lead = main.length ? main.splice(leadIdx, 1)[0] : null;
  const n = Math.min(4, main.length) & ~1; // even, for the two-column grid
  return { lead, secondary: main.slice(0, n), stories: main.slice(n, 50), boxes, updated: latest(results) };
}

// From the last 24 hours, stories about your teams go first, then priority sources; the rest stays newest first.
function priorityFirst(rows) {
  const cutoff = now() - DAY;
  const fresh = (s) => s.published_at > cutoff;
  const teams = (s) => s.watch && fresh(s);
  const pri = (s) => !teams(s) && s.priority && fresh(s);
  return [...rows.filter(teams), ...rows.filter(pri), ...rows.filter((s) => !teams(s) && !pri(s))];
}

function latest(rows) {
  return rows.reduce((m, s) => Math.max(m, s.published_at || 0), 0) || null;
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

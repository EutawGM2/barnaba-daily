// The Trade dashboard and the supplier opportunity feed. The AI's reading of each story (desk sections, impact,
// a why-it-matters line, opportunity scores) is written by ingest/trade_desk.py; this file only sorts it.

const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
const COLS = 'id, url, title, summary, source, image, tab, section, reason, is_top, priority, watch, tags, published_at, fetched_at, desk, impact, point, opp, cov';

// Supplier opportunity score: the default weights (percent). Changed in Settings, stored in D1 as "opp_weights".
export const FACTORS = [
  ['velocity', 'Demonstrated sales velocity', 20],
  ['growth', 'Category growth potential', 15],
  ['fit', 'Portfolio gap and strategic fit', 15],
  ['margin', 'Gross profit potential', 15],
  ['support', 'Supplier financial and marketing support', 10],
  ['difference', 'Competitive differentiation', 10],
  ['ops', 'Operational feasibility', 10],
  ['shelf', 'Shelf life and inventory risk', 5],
];
export const OPP_TYPES = {
  'mid-atlantic expansion': 'Expanding into the Mid-Atlantic',
  'neighboring states': 'Entering neighboring states',
  'seeking distribution': 'Seeking distribution',
  'changing distributors': 'Changing distributors',
  'availability gap': 'Availability gap',
  'retail performance': 'Strong retail performance',
  'international entry': 'International, entering the US',
  'chain authorization': 'Chain authorization',
  'new account': 'New account',
  'new category': 'New category',
  other: 'Other',
};

// Chris's news weights: how much of the Trade tab each part of the business should get (percent).
// Changed on the Trade dashboard, stored in D1 as "news_weights".
export const COVERAGE = [
  ['beer', 'Beer and craft beer', 20],
  ['rtd', 'RTDs and canned cocktails', 18],
  ['consumer', 'Consumer trends and sales data', 15],
  ['local', 'Local and regional market intelligence', 12],
  ['distribution', 'Distribution and competitive intelligence', 10],
  ['na', 'Non-alcoholic and functional beverages', 10],
  ['retail', 'Retail and on-premise developments', 5],
  ['legal', 'Legislation and regulation', 5],
  ['innovation', 'Innovation and emerging categories', 3],
  ['wine', 'Wine and traditional spirits', 2],
];
const COV_LABEL = Object.fromEntries(COVERAGE.map(([k, l]) => [k, l]));

// For stories the AI hasn't labeled yet: a best guess from the headline. Most specific first.
const COV_WORDS = [
  ['na', /non-?alc|alcohol-free|\bN\/A\b|zero-proof|\b0\.0|functional|THC|hemp|mocktail|sober/i],
  ['rtd', /\bRTDs?\b|ready-to-drink|canned cocktail|cocktails? in a can|seltzer|hard tea|spirit-based|highball/i],
  ['legal', /\bTTB\b|legislat|\blaw\b|\bbill\b|regulat|tariff|excise|\btax|liquor board|ABC[A]? |compliance|lawsuit|court/i],
  ['distribution', /distribut|wholesal|Reyes|Breakthru|Southern Glazer|Republic National|three-tier|portfolio/i],
  ['consumer', /consumer|survey|shoppers|Gen Z|millennial|scan data|NIQ|Nielsen|Circana|IRI|sales (rose|fell|data|trends?)|dollar sales|volume/i],
  ['local', /Maryland|Baltimore|Annapolis|\bDC\b|Washington|Delaware|Wilmington|Virginia|Severna|Anne Arundel|Montgomery County|Howard County/],
  ['retail', /grocery|retailer|Walmart|Costco|Kroger|Total Wine|convenience|c-store|restaurant|\bbars?\b|on-premise|chain/i],
  ['wine', /\bwine|winery|vineyard|spirits|whiskey|whisky|bourbon|tequila|vodka|\bgin\b|\brum\b|distill/i],
  ['innovation', /launch|innovation|new product|debut|unveil|introduc|packag|limited release/i],
  ['beer', /beer|brew|\bale\b|lager|\bIPA\b|stout|pilsner|taproom|hops|cider/i],
];
export function coverageOf(s) {
  if (s.cov) return s.cov;
  const text = `${s.title} ${s.summary || ''}`;
  const hit = COV_WORDS.find(([, re]) => re.test(text));
  return hit ? hit[0] : null;
}

export async function getNewsWeights(env) {
  const def = Object.fromEntries(COVERAGE.map(([k, , w]) => [k, w]));
  try {
    const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'news_weights'").first();
    const saved = r ? JSON.parse(r.value) : {};
    for (const k of Object.keys(def)) if (Number.isFinite(saved[k]) && saved[k] >= 0 && saved[k] <= 100) def[k] = saved[k];
  } catch { /* defaults */ }
  return def;
}

export async function setNewsWeights(env, w) {
  const out = {};
  for (const [k] of COVERAGE) {
    const v = Math.round(Number(w && w[k]));
    if (!Number.isFinite(v) || v < 0 || v > 100) return null;
    out[k] = v;
  }
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('news_weights', ?)").bind(JSON.stringify(out)).run();
  return out;
}

// A weight as a multiplier around 1: an average area (an even share) is 1, twice an even share 1.4, nothing 0.6.
// Weights are read as shares of their total, so they work even if they don't add up to 100.
export function coverageBoost(newsWeights) {
  const total = Object.values(newsWeights).reduce((a, b) => a + b, 0) || 1;
  const even = total / COVERAGE.length;
  return (cov) => (cov && cov in newsWeights ? 0.6 + 0.4 * Math.min(3, newsWeights[cov] / even) : 1);
}
export const coverageLabel = (cov) => COV_LABEL[cov] || null;

export async function getWeights(env) {
  const def = Object.fromEntries(FACTORS.map(([k, , w]) => [k, w]));
  try {
    const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'opp_weights'").first();
    const saved = r ? JSON.parse(r.value) : {};
    for (const k of Object.keys(def)) if (Number.isFinite(saved[k]) && saved[k] >= 0 && saved[k] <= 100) def[k] = saved[k];
  } catch { /* defaults */ }
  return def;
}

export async function setWeights(env, w) {
  const out = {};
  for (const [k] of FACTORS) {
    const v = Math.round(Number(w && w[k]));
    if (!Number.isFinite(v) || v < 0 || v > 100) return null;
    out[k] = v;
  }
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('opp_weights', ?)").bind(JSON.stringify(out)).run();
  return out;
}

// 0-100 from the factors the story gave a basis for; coverage = the share of the total weight those factors carry.
export function oppScore(opp, weights) {
  let got = 0, known = 0, total = 0;
  for (const [k] of FACTORS) {
    const w = weights[k] || 0;
    total += w;
    const v = opp.scores ? opp.scores[k] : null;
    if (v === null || v === undefined) continue;
    known += w;
    got += w * ((v - 1) / 4);
  }
  if (!known) return { score: null, coverage: 0 };
  return { score: Math.round((got / known) * 100), coverage: Math.round((known / (total || 1)) * 100) / 100 };
}

// Watchlist names in a headline or summary. Case matters, so "Notch" (a brand) doesn't match "top-notch".
function matcher(names) {
  const list = names.filter(Boolean).map((n) => ({ n, re: new RegExp(`(^|[^A-Za-z])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z])`) }));
  return (s) => {
    const text = `${s.title} ${s.summary || ''}`;
    const hit = list.find((x) => x.re.test(text));
    return hit ? hit.n : null;
  };
}

const desks = (s) => (s.desk ? s.desk.split(',') : []);
const slim = (s, extra = {}) => ({
  id: s.id, url: s.url, title: s.title, summary: s.summary, source: s.source, image: s.image, tab: 'trade', section: s.section,
  published_at: s.published_at, fetched_at: s.fetched_at, impact: s.impact, point: s.point, tags: s.tags, reason: s.reason, ...extra,
});

async function tradeRows(env, days, limit) {
  try {
    const { results } = await env.DB.prepare(
      `SELECT ${COLS} FROM stories WHERE tab = 'trade' AND published_at > ? ORDER BY published_at DESC LIMIT ?`
    ).bind(now() - days * DAY, limit).all();
    return results;
  } catch (err) {
    console.error('trade rows', err); // before migration 0009
    return [];
  }
}

// How much a story matters on the dashboard: the AI's impact, scaled by your news weight for its coverage area,
// plus your watchlists and the region, less its age.
function value(s, t, flags) {
  const age = (t - s.published_at) / 3600;
  return (s.impact || 2) * flags.boost + (flags.supplier ? 2 : 0) + (flags.competitor ? 1.5 : 0) + (flags.market ? 1 : 0) - age / 12;
}

export async function tradeDesk(env, mutes) {
  const t = now();
  const [rows, wl, weights, news] = await Promise.all([
    tradeRows(env, 7, 600),
    env.DB.prepare("SELECT kind, value FROM watchlists WHERE kind IN ('supplier', 'distributor', 'competitor')").all(),
    getWeights(env),
    getNewsWeights(env),
  ]);
  const boostOf = coverageBoost(news);
  const names = (k) => wl.results.filter((r) => r.kind === k).map((r) => r.value);
  const isSupplier = matcher(names('supplier'));
  const isCompetitor = matcher([...names('distributor'), ...names('competitor')]);
  const list = [];
  for (const s of rows) {
    if ((s.tags || '').includes('off-topic') || (s.source && mutes.has(`outlet:${s.source}`))) continue;
    const d = desks(s);
    const supplier = isSupplier(s), competitor = isCompetitor(s);
    const market = d.includes('market') || s.section === 'market' || s.section === 'openings';
    const cov = coverageOf(s);
    list.push({ s, d, supplier, competitor, market, cov, v: value(s, t, { supplier, competitor, market, boost: boostOf(cov) }) });
  }
  const byValue = [...list].sort((a, b) => b.v - a.v);
  const used = new Set();
  const pick = (pred, n, { exclusive = true, src = byValue } = {}) => {
    const out = [];
    for (const x of src) {
      if (out.length >= n) break;
      if (exclusive && used.has(x.s.id)) continue;
      if (!pred(x)) continue;
      if (exclusive) used.add(x.s.id);
      out.push(x);
    }
    return out;
  };
  const card = (x, extra = {}) => slim(x.s, {
    match: x.supplier || x.competitor || null, cov: x.cov, ...extra,
  });

  // 1. Today's briefing: the 5-10 most consequential stories of the last day and a half.
  const day = t - 36 * 3600;
  let briefing = pick((x) => x.s.published_at > day && (x.s.impact || 0) >= 4, 10);
  if (briefing.length < 5) briefing = briefing.concat(pick((x) => x.s.published_at > day && (x.s.impact || 0) >= 3, 5 - briefing.length));
  if (briefing.length < 5) briefing = briefing.concat(pick((x) => x.s.published_at > day, 5 - briefing.length));

  // 2. What changed: the phone compares these with your last visit.
  const recent = list.filter((x) => x.s.fetched_at > t - 3 * DAY && ((x.s.impact || 0) >= 3 || x.supplier || x.competitor))
    .sort((a, b) => b.s.fetched_at - a.s.fetched_at).slice(0, 60).map((x) => card(x));

  const newest = [...list].sort((a, b) => b.s.published_at - a.s.published_at);
  const suppliers = pick((x) => x.supplier, 8, { exclusive: false, src: newest });
  // Each box answers its own question, so a story can be in Today's Briefing and in, say, Competitor Watch.
  const all = { exclusive: false };
  const competitors = pick((x) => x.competitor || x.d.includes('competitors'), 6, all);
  const market = pick((x) => x.market, 8, all);
  const consumer = pick((x) => x.d.includes('consumer'), 5, all);
  const products = pick((x) => x.d.includes('products'), 6, all);
  const risk = pick((x) => x.d.includes('risk'), 6, { exclusive: false });
  const sales = pick((x) => x.d.includes('sales') && (x.s.impact || 0) >= 3, 8, { exclusive: false });
  const opps = oppList(list.map((x) => x.s), weights).slice(0, 4);

  return {
    briefing: briefing.map((x) => card(x)),
    recent,
    suppliers: suppliers.map((x) => card(x)),
    competitors: competitors.map((x) => card(x)),
    market: market.map((x) => card(x)),
    consumer: consumer.map((x) => card(x)),
    products: products.map((x) => card(x)),
    opportunities: opps,
    risk: risk.map((x) => card(x)),
    sales: sales.map((x) => card(x)),
    read: rows.filter((s) => s.desk !== null && s.desk !== undefined).length,
    total: rows.length,
  };
}

// Opportunity cards, best first. Several stories about one brand become one card.
function oppList(rows, weights) {
  const out = new Map();
  for (const s of rows) {
    if (!s.opp || (s.tags || '').includes('off-topic')) continue;
    let o;
    try { o = JSON.parse(s.opp); } catch { continue; }
    const { score, coverage } = oppScore(o, weights);
    const key = (o.brand || s.id).toLowerCase();
    const item = { ...slim(s), opp: o, type: o.type, typeLabel: OPP_TYPES[o.type] || 'Other', brand: o.brand, note: o.note, scores: o.scores,
      score, coverage, rankBy: (score ?? 30) * (0.6 + 0.4 * coverage) };
    const cur = out.get(key);
    if (!cur) out.set(key, { ...item, more: [] });
    else if (item.rankBy > cur.rankBy) out.set(key, { ...item, more: [slim(cur), ...cur.more].slice(0, 4) });
    else cur.more = [...cur.more, slim(s)].slice(0, 4);
  }
  return [...out.values()].sort((a, b) => b.rankBy - a.rankBy);
}

export async function opportunities(env, mutes) {
  const [rows, weights] = await Promise.all([tradeRows(env, 30, 800), getWeights(env)]);
  const list = oppList(rows.filter((s) => !(s.source && mutes.has(`outlet:${s.source}`))), weights);
  return { opportunities: list.slice(0, 80), weights, factors: FACTORS.map(([k, label, w]) => ({ key: k, label, default: w })), types: OPP_TYPES };
}

// The commercial calendar's changes (lead times, dates, notes), kept as one JSON value in D1.
export async function getCalendar(env) {
  try {
    const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'trade_calendar'").first();
    return r ? JSON.parse(r.value) : {};
  } catch { return {}; }
}

export async function setCalendar(env, cal) {
  const s = JSON.stringify(cal || {});
  if (s.length > 60000) return null;
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('trade_calendar', ?)").bind(s).run();
  return cal;
}

// The Events page: upcoming festivals worth a sponsorship look (found daily by ingest/festivals.py).
const FEST_STATUS = ['', 'looking', 'contacted', 'sponsoring', 'pass'];
export async function festivals(env) {
  const today = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10); // close enough to New York's date
  try {
    const { results } = await env.DB.prepare(
      `SELECT id, name, kinds, start_date, end_date, approx, venue, town, state, organizer, sponsors, asks, summary, url, source,
        first_seen, status, notes FROM festivals WHERE COALESCE(end_date, start_date) >= ? ORDER BY start_date, name LIMIT 300`,
    ).bind(today).all();
    const last = await env.DB.prepare('SELECT MAX(fetched_at) AS t FROM festivals').first();
    return { festivals: results, checked_at: last ? last.t : null };
  } catch (err) {
    console.error('festivals', err); // before migration 0012
    return { festivals: [], checked_at: null };
  }
}

export async function setFestival(env, b) {
  if (!b || typeof b.id !== 'string' || b.id.length > 32) return null;
  const status = FEST_STATUS.includes(b.status) ? b.status : null;
  const notes = typeof b.notes === 'string' ? b.notes.trim().slice(0, 1000) : null;
  if (status === null && notes === null) return null;
  await env.DB.prepare('UPDATE festivals SET status = COALESCE(?, status), notes = COALESCE(?, notes) WHERE id = ?')
    .bind(status, notes, b.id).run();
  return { id: b.id, status, notes };
}

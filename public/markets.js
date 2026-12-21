// Barnaba Daily: Markets → My Holdings, Index Board, This Week, Earnings and Tools. Plain JavaScript, no build step.
// The data comes from /api/markets, built twice a day by ingest/markets.py (Yahoo Finance prices, the US Treasury's
// yield curve, CNN's Fear & Greed, the Fed and government release calendars, Finnhub's earnings calendar). Today's
// prices come from the live strip (/api/live), which the Worker refreshes every 15 minutes.
// Your share counts, watched tickers and calculator inputs stay on this phone (localStorage), never on the server.
(() => {
  'use strict';

  const A = () => window.BDApp;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safe = (u) => (/^https:\/\//.test(u || '') ? u : '#');
  const SHARES = 'bd-mk-shares', WATCH = 'bd-mk-watch', CALC = 'bd-mk-calc';
  let data = null, loadedAt = 0;
  let range = '1y';         // Holdings chart range
  let openRow = null;       // Index Board row showing its year chart
  let secPeriod = 'd1';     // Sector heatmap: d1, w1, m1, ytd or y1
  let secOpen = null;       // Sector heatmap: the tile tapped for its details
  let earnView = null;      // Earnings: this, next or last week (first visit: this week, or last week's results if this week has none)
  let earnFilter = 'all';   // Earnings: all, industry, funds
  let look = null;          // Tools: the ticker being looked up { symbol, range, res }

  async function load(force) {
    if (data && !force && Date.now() - loadedAt < 10 * 60 * 1000) return data;
    try {
      const r = await fetch('/api/markets', { cache: force ? 'no-cache' : 'default' });
      if (!r.ok) throw new Error(r.status);
      data = await r.json();
      loadedAt = Date.now();
      localStorage.setItem('bd-markets', JSON.stringify(data));
    } catch {
      try { data = JSON.parse(localStorage.getItem('bd-markets')); } catch { data = null; }
      if (data) A().toast('Offline: showing the last market data loaded');
    }
    return data || {};
  }
  async function loadLive(force) {
    try {
      const r = await fetch('/api/live', { cache: force ? 'no-cache' : 'default' });
      if (r.ok) A().store.set('bd-live', await r.json());
    } catch { /* keep the last copy */ }
  }

  // ---------------------------------------------------------------- helpers
  const sub = (on) => A().marketsSub(on);
  const parseDay = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
  const dayStr = (d) => d.toLocaleDateString('en-CA');
  const todayStr = () => dayStr(new Date());
  const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return dayStr(d); };
  const daysUntil = (s) => Math.round((parseDay(s) - parseDay(todayStr())) / 864e5);
  const dayName = (s, o = { weekday: 'long', month: 'short', day: 'numeric' }) => parseDay(s).toLocaleDateString('en-US', o);
  // The Monday of the week to show: this week, or next week from Saturday on.
  function weekStart() {
    const d = new Date();
    const wd = (d.getDay() + 6) % 7; // Monday = 0
    d.setDate(d.getDate() - wd + (wd >= 5 ? 7 : 0));
    return dayStr(d);
  }
  const money = (n, dp = 2) => (n === null || n === undefined || Number.isNaN(n) ? '–'
    : `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })}`);
  const big = (n) => {
    if (n === null || n === undefined) return '–';
    const a = Math.abs(n);
    if (a >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
    if (a >= 1e9) return `$${(n / 1e9).toFixed(a >= 1e11 ? 0 : 1)}B`;
    if (a >= 1e6) return `$${(n / 1e6).toFixed(0)}M`;
    return money(n, 0);
  };
  const price = (v, unit = '') => {
    if (v === null || v === undefined) return '–';
    if (unit === '%') return `${v.toFixed(2)}%`;
    const s = v >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: v >= 10000 ? 0 : 2, minimumFractionDigits: v >= 10000 ? 0 : 2 }) : v.toFixed(2);
    return unit === '$' ? `$${s}` : s;
  };
  const pct = (v, dp = 1) => (v === null || v === undefined ? '<span class="muted">–</span>'
    : `<span class="${v >= 0 ? 'up' : 'down'}">${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(dp)}%</span>`);
  const arrow = (v) => (v === null || v === undefined ? '' : v >= 0 ? '▲' : '▼');
  const updated = (d) => (d && d.updated ? `<p class="stamp">Updated ${esc(A().ago(d.updated))}</p>` : '');
  const getJSON = (k, def) => { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } };
  const setJSON = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const shares = () => getJSON(SHARES, {});

  // Today's price for a symbol: the live strip's (every 15 min) when it's newer than the markets job's.
  function liveFor(sym) {
    const mk = (A().store.get('bd-live', null) || {}).markets || {};
    return [...(mk.holdings || []), ...(mk.indexes || []), ...(mk.extras || [])].find((q) => q.symbol === sym) || null;
  }
  function now(q) {
    const l = liveFor(q.symbol);
    if (l && l.price !== null && (!q.at || (l.at || 0) >= q.at)) return { price: l.price, pct: l.pct, change: l.change, at: l.at, spark: l.spark, prev: l.prev };
    return { price: q.price, pct: q.pct, change: q.price && q.prev ? q.price - q.prev : null, at: q.at, spark: null, prev: q.prev };
  }

  // A line chart with a light fill, its high and low marked, and dates under it.
  function lineChart(vals, { w = 340, h = 120, times = null, cls = '', base = null, unit = '' } = {}) {
    const pts = (vals || []).filter((v) => typeof v === 'number');
    if (pts.length < 3) return '<div class="mk-nochart muted">No chart yet</div>';
    const lo = Math.min(...pts, ...(base !== null ? [base] : [])), hi = Math.max(...pts, ...(base !== null ? [base] : []));
    const span = hi - lo || 1, top = 14, bot = times ? 30 : 16;
    const x = (i) => ((i / (pts.length - 1)) * w).toFixed(1);
    const y = (v) => (top + (1 - (v - lo) / span) * (h - top - bot)).toFixed(1);
    const line = pts.map((v, i) => `${x(i)},${y(v)}`).join(' ');
    const up = pts[pts.length - 1] >= pts[0];
    const iHi = pts.indexOf(Math.max(...pts)), iLo = pts.indexOf(Math.min(...pts));
    const lab = (i, v, above) => `<text x="${Math.min(w - 2, Math.max(2, x(i)))}" y="${above ? Number(y(v)) - 4 : Number(y(v)) + 11}" text-anchor="${i < pts.length * 0.15 ? 'start' : i > pts.length * 0.85 ? 'end' : 'middle'}">${esc(price(v, unit))}</text>`;
    const fmt = (t) => new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: times && times[times.length - 1] - times[0] > 300 * 86400 ? '2-digit' : undefined });
    const dates = times && times.length === pts.length ? `<text x="0" y="${h - 2}" text-anchor="start" class="mk-ax">${esc(fmt(times[0]))}</text><text x="${w}" y="${h - 2}" text-anchor="end" class="mk-ax">${esc(fmt(times[times.length - 1]))}</text>` : '';
    const baseLine = base !== null ? `<line x1="0" x2="${w}" y1="${y(base)}" y2="${y(base)}" class="sp-prev"/>` : '';
    return `<svg class="mk-chart ${up ? 'up' : 'down'} ${cls}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Price chart">
      ${baseLine}<polygon points="0,${h - bot} ${line} ${w},${h - bot}" class="sp-fill"/><polyline points="${line}" class="sp-line"/>
      <circle cx="${x(pts.length - 1)}" cy="${y(pts[pts.length - 1])}" r="2.6" class="mk-dot"/>
      <g class="mk-lab">${iHi !== pts.length - 1 ? lab(iHi, pts[iHi], true) : ''}${iLo !== pts.length - 1 && iLo !== iHi ? lab(iLo, pts[iLo], false) : ''}</g>${dates}</svg>`;
  }
  function spark(vals, up) {
    const pts = (vals || []).filter((v) => typeof v === 'number');
    if (pts.length < 3) return '';
    const W = 84, H = 26, lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
    const line = pts.map((v, i) => `${((i / (pts.length - 1)) * W).toFixed(1)},${(H - 2 - ((v - lo) / span) * (H - 4)).toFixed(1)}`).join(' ');
    return `<svg class="spark ${up ? 'up' : 'down'}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">
      <polygon points="0,${H} ${line} ${W},${H}" class="sp-fill"/><polyline points="${line}" class="sp-line"/></svg>`;
  }
  // Cuts a year of points down to the chosen range.
  function sliceRange(c, r) {
    if (!c || !c.t) return { t: [], c: [] };
    const nowS = Date.now() / 1000;
    const from = r === '1m' ? nowS - 31 * 86400 : r === '3m' ? nowS - 92 * 86400
      : r === 'ytd' ? new Date(new Date().getFullYear(), 0, 1).getTime() / 1000 - 86400 * 3 : 0;
    const keep = c.t.map((t, i) => i).filter((i) => c.t[i] >= from);
    return { t: keep.map((i) => c.t[i]), c: keep.map((i) => c.c[i]) };
  }
  function rangeBar(lo, hi, v) {
    if (lo === null || hi === null || v === null || hi <= lo) return '';
    const p = Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
    return `<div class="mk-range"><span>${esc(price(lo))}</span><div class="mk-rbar"><i style="left:${p.toFixed(1)}%"></i></div><span>${esc(price(hi))}</span></div>
      <div class="mk-rcap muted">52-week low and high${p > 95 ? ' · near its high' : p < 5 ? ' · near its low' : ''}</div>`;
  }

  // Markets stories (from the feed already on the phone) that mention any of these words.
  function storiesAbout(words, title, n = 5) {
    const d = A().store.get('bd-feed-markets', null);
    if (!d || !words.length) return '';
    const re = new RegExp(`\\b(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i');
    const seen = new Set();
    const all = [d.lead, ...(d.secondary || []), ...(d.stories || []), ...(d.boxes || []).flatMap((b) => b.stories || [])]
      .filter((s) => s && !seen.has(s.id) && seen.add(s.id) && re.test(`${s.title} ${s.summary || ''}`))
      .sort((a, b) => b.published_at - a.published_at).slice(0, n);
    if (!all.length) return '';
    A().resetThumbs();
    return `<section class="section"><h2 class="sc label">${esc(title)}</h2>${all.map((s) => A().itemHtml(s, false)).join('')}</section>`;
  }

  // ======================================================================== My Holdings
  function holdingsHtml(d) {
    const hs = d.holdings || [];
    if (!hs.length) return `${sub('holdings')}<div class="empty">Your holdings show up after the markets robot's first run (about 6:25 AM and 4:40 PM).</div>`;
    const sh = shares();
    let total = 0, dayChg = 0, have = false;
    const mix = { us: 0, intl: 0 };
    const cards = hs.map((h) => {
      const n = now(h);
      const k = Number(sh[h.symbol]) || 0;
      const value = k * (n.price || 0);
      if (k) {
        have = true; total += value; dayChg += k * (n.change || 0);
        mix[h.region === 'intl' ? 'intl' : 'us'] += value;
      }
      const c = sliceRange(h.chart, range);
      if (range === '1y' || !c.c.length) Object.assign(c, h.chart);
      // Today's 15-minute prices, when the range is "1D".
      const day = range === '1d' ? n.spark : null;
      const r = h.ret || {};
      const dv = h.dividends || {};
      const last = (dv.recent || [])[dv.recent ? dv.recent.length - 1 : 0];
      return `<article class="mk-hold" id="mk-${esc(h.symbol)}">
        <div class="mk-hhead">
          <div><h3>${esc(h.symbol)}</h3><div class="mk-hname">${esc(h.name)}</div></div>
          <div class="mk-hprice"><b>${esc(money(n.price))}</b><small class="${(n.pct || 0) >= 0 ? 'up' : 'down'}">${arrow(n.pct)} ${n.change !== null ? esc(money(Math.abs(n.change))) : ''} (${n.pct !== null && n.pct !== undefined ? esc(Math.abs(n.pct).toFixed(2)) : '–'}%) today</small></div>
        </div>
        ${h.blurb ? `<p class="mk-blurb">${esc(h.blurb)}</p>` : ''}
        ${day ? lineChart(day, { base: n.prev, h: 110 }) : lineChart(c.c, { times: c.t, h: 120 })}
        <div class="mk-rets">
          <div><small>1 Mo</small>${pct(r.m1)}</div><div><small>YTD</small>${pct(r.ytd)}</div><div><small>1 Yr</small>${pct(r.y1)}</div>
          <div><small>5 Yr avg</small>${pct(r.y5a)}</div><div><small>10 Yr avg</small>${pct(r.y10a)}</div>
        </div>
        ${rangeBar(h.lo52, h.hi52, n.price)}
        <div class="mk-facts">
          ${dv.yield ? `<div><small>Dividend yield</small><b>${esc(dv.yield.toFixed(2))}%</b><span class="muted">${esc(money(dv.ttm))}/share last 12 mo${dv.per_year ? `, paid ${dv.per_year === 4 ? 'quarterly' : dv.per_year === 1 ? 'yearly' : `${dv.per_year}× a year`}` : ''}</span></div>` : ''}
          ${last ? `<div><small>Last dividend</small><b>${esc(money(last.amount, 3))}</b><span class="muted">${esc(dayName(last.date, { month: 'short', day: 'numeric', year: 'numeric' }))}</span></div>` : ''}
          ${h.expense !== null && h.expense !== undefined ? `<div><small>Yearly fee</small><b>${esc(h.expense.toFixed(2))}%</b><span class="muted">${esc(money(h.expense * 100, 0))} a year per $10,000</span></div>` : ''}
        </div>
        <label class="mk-shares"><span>Shares I own</span>
          <input type="number" inputmode="decimal" min="0" step="any" placeholder="0" value="${k || ''}" data-mk-shares="${esc(h.symbol)}" aria-label="Shares of ${esc(h.symbol)} I own"></label>
        ${k ? `<div class="mk-mine">Worth <b>${esc(money(value))}</b> · <span class="${n.change >= 0 ? 'up' : 'down'}">${n.change >= 0 ? '+' : '−'}${esc(money(Math.abs(k * (n.change || 0))))} today</span>${dv.ttm ? ` · about <b>${esc(money(k * dv.ttm, 0))}</b> a year in dividends` : ''}${h.expense ? ` · fee about ${esc(money(value * h.expense / 100, 0))} a year` : ''}</div>` : ''}
      </article>`;
    }).join('');
    const ranges = [['1d', '1D'], ['1m', '1M'], ['3m', '3M'], ['ytd', 'YTD'], ['1y', '1Y']];
    const usPct = total ? Math.round((mix.us / total) * 100) : 0;
    const summary = have ? `<div class="mk-total">
        <div class="sc">Your holdings</div><div class="mk-tv">${esc(money(total))}</div>
        <div class="${dayChg >= 0 ? 'up' : 'down'}">${dayChg >= 0 ? '▲ +' : '▼ −'}${esc(money(Math.abs(dayChg)))} today (${esc(Math.abs(total - dayChg ? (dayChg / (total - dayChg)) * 100 : 0).toFixed(2))}%)</div>
        <div class="mk-mix" aria-label="${usPct}% US, ${100 - usPct}% international"><i style="width:${usPct}%"></i></div>
        <div class="mk-mixcap"><span>US ${usPct}%</span><span>International ${100 - usPct}%</span></div>
      </div>`
      : '<p class="mk-hint">Type in how many shares you own of each fund to see what they\'re worth and how much they moved today. The numbers stay on this phone.</p>';
    return `${sub('holdings')}
      <section class="section">
        <div class="sc label">My Holdings</div>
        ${summary}
        <div class="seg mk-seg" role="group" aria-label="Chart range">${ranges.map(([k, n]) => `<button type="button" data-mk-range="${k}" aria-pressed="${range === k}">${n}</button>`).join('')}</div>
        ${cards}
        <p class="bo-src">Prices from Yahoo Finance, today's every 15 minutes. Returns include price only; the 5- and 10-year averages include dividends reinvested. Past returns don't promise future ones.</p>
      </section>
      ${storiesAbout(['Vanguard', 'S&P 500', ...hs.map((h) => h.symbol)], 'News About Your Funds')}
      ${updated(d)}`;
  }

  // ======================================================================== Index Board
  function boardRow(q) {
    const n = now(q);
    const up = (n.pct || 0) >= 0;
    const r = q.ret || {};
    const open = openRow === q.symbol;
    // A rate (the 10-year yield) moves in points, not percent.
    const chg = q.points ? (n.change !== null && n.change !== undefined ? `${Math.abs(n.change).toFixed(2)} pts` : '–')
      : `${n.pct !== null && n.pct !== undefined ? Math.abs(n.pct).toFixed(2) : '–'}%`;
    const ret = (v) => (q.points ? (v === null || v === undefined ? '<span class="muted">–</span>' : `<span class="${v > 0 ? 'down' : 'up'}">${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} pts</span>`) : pct(v));
    return `<li class="mk-brow${open ? ' open' : ''}">
      <button type="button" class="mk-bbtn" data-mk-row="${esc(q.symbol)}" aria-expanded="${open}">
        <span class="mk-bname">${esc(q.name)}</span>
        <span class="mk-bspark">${spark(n.spark && n.spark.length > 2 ? n.spark : q.chart3, n.spark && n.spark.length > 2 ? up : (q.chart3 || [0])[q.chart3 ? q.chart3.length - 1 : 0] >= (q.chart3 || [0])[0])}</span>
        <span class="mk-bnum"><b>${esc(price(n.price, q.unit))}</b><small class="${up ? 'up' : 'down'}">${arrow(n.pct)} ${esc(chg)}</small></span>
      </button>
      ${open ? `<div class="mk-bmore">
        ${q.why ? `<p class="mk-why">${esc(q.why)}</p>` : ''}
        ${lineChart(q.chart && q.chart.c, { times: q.chart && q.chart.t, unit: q.unit })}
        <div class="mk-rets"><div><small>1 Mo</small>${ret(r.m1)}</div><div><small>3 Mo</small>${ret(r.m3)}</div><div><small>YTD</small>${ret(r.ytd)}</div><div><small>1 Yr</small>${ret(r.y1)}</div></div>
        ${rangeBar(q.lo52, q.hi52, n.price)}
      </div>` : ''}
    </li>`;
  }

  // ---------------------------------------------------------------- sector heatmap
  // One tile per S&P 500 sector, best to worst, shaded green (up) or red (down) by how big the move is.
  // "Today" uses the live strip's prices (every 15 min) when they're newer than the markets job's.
  const SEC_PERIODS = [['d1', 'Today', 2], ['w1', 'Week', 4], ['m1', 'Month', 7], ['ytd', 'YTD', 20], ['y1', 'Year', 25]];
  function sectorRet(q, p) {
    if (p === 'd1') {
      const l = ((A().store.get('bd-live', null) || {}).markets || {}).sectors || [];
      const lq = l.find((x) => x.symbol === q.symbol);
      if (lq && lq.pct !== null && lq.pct !== undefined && (!q.at || (lq.at || 0) >= q.at)) return lq.pct;
    }
    return (q.ret || {})[p] ?? null;
  }
  function sectorsHtml(list) {
    const all = list || [];
    const secs = all.filter((q) => q.symbol !== 'SPY');
    if (!secs.length) return '';
    const [, label, cap] = SEC_PERIODS.find(([k]) => k === secPeriod) || SEC_PERIODS[0];
    const spy = all.find((q) => q.symbol === 'SPY');
    const bench = spy ? sectorRet(spy, secPeriod) : null;
    const rows = secs.map((q) => ({ q, v: sectorRet(q, secPeriod) }))
      .sort((a, b) => (b.v ?? -1e9) - (a.v ?? -1e9));
    const tile = ({ q, v }) => {
      // Shade: a gray middle for flat, then stronger green or red up to the period's "big move" size.
      const k = v === null ? 0 : Math.min(1, Math.abs(v) / cap);
      const mix = v === null || Math.abs(v) < cap * 0.04 ? 0 : Math.round(14 + 70 * k);
      const bg = mix ? `background:color-mix(in srgb, var(--${v >= 0 ? 'up' : 'down'}) ${mix}%, var(--paper))` : '';
      const beat = bench !== null && v !== null ? (v >= bench ? 'beat' : 'lag') : '';
      return `<button type="button" class="sec-t${mix >= 50 ? ' hot' : ''}${mix ? '' : ' flat'}${secOpen === q.symbol ? ' on' : ''}" style="${bg}"
        data-mk-sec="${esc(q.symbol)}" aria-label="${esc(q.short)}, ${v === null ? 'no data' : `${v >= 0 ? 'up' : 'down'} ${Math.abs(v).toFixed(1)} percent`}${beat ? `, ${beat === 'beat' ? 'ahead of' : 'behind'} the S&amp;P 500` : ''}">
        <span class="sec-n">${esc(q.short)}</span>
        <b>${v === null ? '–' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(secPeriod === 'd1' ? 2 : 1)}%`}</b>
        <small>${esc(q.symbol)}</small></button>`;
    };
    const open = secOpen && secs.find((q) => q.symbol === secOpen);
    const detail = open ? `<div class="sec-more">
        <p><b>${esc(open.short)} (${esc(open.symbol)})</b> ${esc(open.what || '')}</p>
        <div class="mk-rets sec-rets">${SEC_PERIODS.map(([k, n]) => `<div><small>${n}</small>${pct(sectorRet(open, k), k === 'd1' ? 2 : 1)}</div>`).join('')}</div>
        <p class="bo-src"><a href="#markets/tools" data-mk-pick="${esc(open.symbol)}">${esc(open.symbol)} chart in Tools →</a></p>
      </div>` : '';
    const up = rows.filter((r) => r.v !== null && r.v > 0).length;
    return `<section class="section mk-sec"><h2 class="sc label">Sector Heatmap</h2>
      <div class="seg mk-seg" role="group" aria-label="Heatmap period">${SEC_PERIODS.map(([k, n]) => `<button type="button" data-mk-secp="${k}" aria-pressed="${k === secPeriod}">${n}</button>`).join('')}</div>
      <p class="mk-cap muted">${label === 'Today' ? 'Today' : `Over the ${label === 'YTD' ? 'year so far' : `last ${label.toLowerCase()}`}`}: ${up} of ${rows.length} sectors up${bench !== null ? `; the S&amp;P 500 ${pct(bench, secPeriod === 'd1' ? 2 : 1)}` : ''}. Best to worst. Tap a tile for what's in it.</p>
      <div class="sec-grid">${rows.map(tile).join('')}${spy && rows.length % 3 ? `<div class="sec-t sec-bench"><span class="sec-n">Whole S&amp;P 500</span>
        <b>${bench === null ? '–' : `${bench >= 0 ? '+' : '−'}${Math.abs(bench).toFixed(secPeriod === 'd1' ? 2 : 1)}%`}</b><small>SPY</small></div>` : ''}</div>
      <div class="sec-key" aria-hidden="true"><span>−${cap}%</span><i></i><span>0</span><i class="u"></i><span>+${cap}%</span></div>
      ${detail}
      <p class="bo-src">Each sector is its SPDR fund (XLK, XLF and so on) from Yahoo Finance.</p>
    </section>`;
  }

  function fearGreedHtml(f) {
    if (!f) return '';
    const ang = (v) => Math.PI * (1 - v / 100);
    const pt = (v, r) => [100 + r * Math.cos(ang(v)), 100 - r * Math.sin(ang(v))].map((x) => x.toFixed(1)).join(',');
    const bands = [[0, 25, 'Extreme fear'], [25, 45, 'Fear'], [45, 55, 'Neutral'], [55, 75, 'Greed'], [75, 100, 'Extreme greed']];
    const arcs = bands.map(([a, b], i) => `<path d="M${pt(a, 80)} A80,80 0 0 1 ${pt(b, 80)}" class="fg-b fg${i}"/>`).join('');
    const word = (v) => (bands.find(([a, b]) => v >= a && v < b) || bands[4])[2];
    const rows = [['Last close', f.prev], ['A week ago', f.week], ['A month ago', f.month], ['A year ago', f.year]];
    return `<section class="section mk-fg"><h2 class="sc label">Fear &amp; Greed</h2>
      <div class="fg-wrap">
        <svg viewBox="0 0 200 112" class="fg-gauge" role="img" aria-label="Fear and Greed ${f.score}: ${esc(word(f.score))}">
          ${arcs}<line x1="100" y1="100" x2="${pt(f.score, 66).split(',')[0]}" y2="${pt(f.score, 66).split(',')[1]}" class="fg-needle"/><circle cx="100" cy="100" r="5" class="fg-hub"/>
        </svg>
        <div class="fg-read"><b>${esc(f.score)}</b><span>${esc(word(f.score))}</span></div>
      </div>
      <ul class="fg-hist">${rows.map(([n, v]) => `<li><span>${n}</span><b>${esc(v)}</b><small>${esc(word(v))}</small></li>`).join('')}</ul>
      <p class="mk-why">CNN's mood gauge for the stock market, from 0 to 100, built from seven signals like momentum, the VIX and demand for safe bonds. Fear often marks a buying chance; greed a time for caution.</p>
      <p class="bo-src"><a href="${esc(safe(f.source))}" target="_blank" rel="noopener">CNN Fear &amp; Greed →</a></p>
    </section>`;
  }

  function ratesHtml(r) {
    if (!r || !r.now) return '';
    const keys = r.keys;
    const W = 340, H = 130, top = 14, bot = 20;
    const vals = [...keys.map((k) => r.now.y[k]), ...keys.map((k) => r.year && r.year.y[k])].filter((v) => typeof v === 'number');
    const lo = Math.floor(Math.min(...vals) * 2) / 2 - 0.25, hi = Math.ceil(Math.max(...vals) * 2) / 2 + 0.25;
    const x = (i) => (14 + (i / (keys.length - 1)) * (W - 28)).toFixed(1);
    const y = (v) => (top + (1 - (v - lo) / (hi - lo)) * (H - top - bot)).toFixed(1);
    const path = (set) => keys.map((k, i) => (typeof set.y[k] === 'number' ? `${x(i)},${y(set.y[k])}` : null)).filter(Boolean).join(' ');
    const svg = `<svg viewBox="0 0 ${W} ${H}" class="mk-curve" role="img" aria-label="Treasury yield curve">
      ${r.year ? `<polyline points="${path(r.year)}" class="yc-old"/>` : ''}<polyline points="${path(r.now)}" class="yc-now"/>
      ${keys.map((k, i) => (typeof r.now.y[k] === 'number' ? `<circle cx="${x(i)}" cy="${y(r.now.y[k])}" r="2.6" class="yc-dot"/><text x="${x(i)}" y="${Number(y(r.now.y[k])) - 6}" text-anchor="middle" class="yc-v">${r.now.y[k].toFixed(2)}</text>` : '')).join('')}
      ${keys.map((k, i) => `<text x="${x(i)}" y="${H - 4}" text-anchor="middle" class="mk-ax">${esc(k.replace(' Mo', 'M').replace(' Yr', 'Y'))}</text>`).join('')}</svg>`;
    const show = ['3 Mo', '2 Yr', '10 Yr', '30 Yr'].filter((k) => keys.includes(k));
    const chg = (k, then) => (then && typeof then.y[k] === 'number' && typeof r.now.y[k] === 'number' ? r.now.y[k] - then.y[k] : null);
    const bp = (v) => (v === null ? '–' : `<span class="${v > 0 ? 'down' : 'up'}">${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v * 100))}</span>`);
    const sp = r.spread;
    return `<section class="section"><h2 class="sc label">Treasury Yields</h2>
      <table class="mk-yt"><thead><tr><th></th>${show.map((k) => `<th>${esc(k)}</th>`).join('')}</tr></thead><tbody>
        <tr><th>Now</th>${show.map((k) => `<td><b>${typeof r.now.y[k] === 'number' ? r.now.y[k].toFixed(2) : '–'}%</b></td>`).join('')}</tr>
        <tr><th>vs. month</th>${show.map((k) => `<td>${bp(chg(k, r.month))}</td>`).join('')}</tr>
        <tr><th>vs. year</th>${show.map((k) => `<td>${bp(chg(k, r.year))}</td>`).join('')}</tr></tbody></table>
      <p class="mk-cap muted">Changes in hundredths of a point ("basis points"). Rising yields usually mean higher mortgage and loan rates.</p>
      ${svg}
      <div class="mk-key"><span class="k-now">Today (${esc(dayName(r.now.date, { month: 'short', day: 'numeric' }))})</span>${r.year ? `<span class="k-old">A year ago</span>` : ''}</div>
      ${sp !== null && sp !== undefined ? `<p class="mk-why">The 10-year pays ${esc(Math.abs(sp).toFixed(2))} points ${sp >= 0 ? 'more' : 'less'} than the 2-year. ${sp < 0 ? 'That "inverted" curve has come before most recessions.' : 'A normal, upward curve: bond buyers expect steady growth.'}</p>` : ''}
      <p class="bo-src">Daily yields from the <a href="${esc(safe(r.source))}" target="_blank" rel="noopener">US Treasury →</a></p>
    </section>`;
  }

  function boardHtml(d) {
    const b = d.board || [];
    if (!b.length) return `${sub('board')}<div class="empty">The index board shows up after the markets robot's first run (about 6:25 AM and 4:40 PM).</div>`;
    const group = (g, title) => {
      const rows = b.filter((q) => q.group === g);
      return rows.length ? `<section class="section"><h2 class="sc label">${title}</h2><ul class="mk-board">${rows.map(boardRow).join('')}</ul></section>` : '';
    };
    const mk = (A().store.get('bd-live', null) || {}).markets || {};
    const fut = (mk.futures || []).length ? `<section class="section"><h2 class="sc label">Futures</h2>
      <p class="mk-cap muted">Trade nearly around the clock, so they show where stocks are leaning before the 9:30 AM open.</p>
      <div class="mk-fut">${mk.futures.map((q) => `<div><small>${esc(q.name)}</small><b>${esc(price(q.price))}</b>${pct(q.pct, 2)}</div>`).join('')}</div></section>` : '';
    return `${sub('board')}
      <p class="mk-hint">Small charts show today when the market's open, otherwise the last 3 months. Tap any line for its year chart and returns.</p>
      ${group('us', 'US Indexes')}${fut}${sectorsHtml(d.sectors)}${group('intl', 'World Indexes')}${group('other', 'Rates, Commodities &amp; More')}
      ${ratesHtml(d.rates)}${fearGreedHtml(d.fear_greed)}
      <p class="bo-src">Prices from Yahoo Finance, refreshed every 15 minutes. Edit the index list in Settings → Watchlists.</p>
      ${updated(d)}`;
  }

  // ======================================================================== This Week
  function weekHtml(d) {
    const cal = d.calendar;
    if (!cal) return `${sub('week')}<div class="empty">The calendar shows up after the markets robot's first run (about 6:25 AM and 4:40 PM).</div>`;
    const mon = weekStart();
    const fri = addDays(mon, 4), nextMon = addDays(mon, 7), nextFri = addDays(mon, 11);
    const today = todayStr();
    const reports = ((d.earnings || {}).reports || []).filter((e) => e.flag === 'industry' || (e.flag === 'funds' && (e.cap || 0) >= 500));
    const evs = (cal.events || []);
    const day = (ds) => {
      const list = evs.filter((e) => e.date === ds);
      const earn = reports.filter((e) => e.date === ds);
      const isToday = ds === today;
      const items = list.map((e) => `<li class="ev ev-${esc(e.level)}">
          <div class="ev-t">${esc(e.time || '')}</div>
          <div class="ev-b"><b>${esc(e.name)}</b>${e.detail ? ` <span class="muted">· ${esc(e.detail)}</span>` : ''}
            ${e.level !== 'low' ? `<p>${esc(e.why)}</p>` : ''}</div></li>`).join('')
        + (earn.length ? `<li class="ev ev-earn"><div class="ev-t">Earnings</div><div class="ev-b">${earn.map((e) => `<b>${esc(e.name)}</b> <span class="muted">(${esc(e.symbol)}${e.hour === 'bmo' ? ', before the open' : e.hour === 'amc' ? ', after the close' : ''})</span>`).join(', ')}</div></li>` : '');
      return `<div class="ev-day${isToday ? ' today' : ''}${ds < today ? ' past' : ''}">
        <h3>${esc(dayName(ds))}${isToday ? ' <span class="pri">today</span>' : ''}</h3>
        ${items ? `<ul class="ev-list">${items}</ul>` : '<p class="muted ev-none">No big reports.</p>'}</div>`;
    };
    const days = (a) => [0, 1, 2, 3, 4].map((i) => day(addDays(a, i))).join('');
    const nf = cal.next_fomc;
    const later = evs.filter((e) => e.date > nextFri && ['high', 'info'].includes(e.level) && e.kind !== 'early');
    const firstHigh = (k) => evs.find((e) => e.kind === k && e.date >= today);
    const watch = ['fomc', 'jobs', 'cpi'].map((k) => firstHigh(k) || (k === 'fomc' && nf && nf.date >= today ? { kind: 'fomc', date: nf.date } : null)).filter(Boolean);
    return `${sub('week')}
      ${watch.length ? `<div class="mk-count">${watch.map((e) => `<div><small>${esc(e.kind === 'fomc' ? 'Next Fed decision' : e.kind === 'jobs' ? 'Next jobs report' : 'Next inflation report')}</small>
        <b>${esc(dayName(e.date, { month: 'short', day: 'numeric' }))}</b><span class="muted">${daysUntil(e.date) === 0 ? 'today' : daysUntil(e.date) === 1 ? 'tomorrow' : `in ${daysUntil(e.date)} days`}</span></div>`).join('')}</div>` : ''}
      <section class="section"><h2 class="sc label">${mon <= today ? 'This Week' : 'Next Week'} · ${esc(dayName(mon, { month: 'short', day: 'numeric' }))}–${esc(dayName(fri, { month: 'short', day: 'numeric' }))}</h2>${days(mon)}</section>
      <section class="section"><h2 class="sc label">${mon <= today ? 'Next Week' : 'The Week After'} · ${esc(dayName(nextMon, { month: 'short', day: 'numeric' }))}–${esc(dayName(nextFri, { month: 'short', day: 'numeric' }))}</h2>${days(nextMon)}</section>
      ${later.length ? `<section class="section"><h2 class="sc label">Coming Up</h2><ul class="ev-later">${later.map((e) => `<li><span>${esc(dayName(e.date, { weekday: 'short', month: 'short', day: 'numeric' }))}</span><b>${esc(e.name)}</b>${e.detail ? ` <span class="muted">${esc(e.detail)}</span>` : ''}</li>`).join('')}</ul></section>` : ''}
      <p class="bo-src">Times are Eastern. Dates from the ${Object.entries(cal.sources || {}).map(([n, u]) => `<a href="${esc(safe(u))}" target="_blank" rel="noopener">${esc(n)}</a>`).join(', ')}; beverage-company earnings from Finnhub.</p>
      ${updated(d)}`;
  }

  // ======================================================================== Earnings
  const FLAGS = { industry: 'Your industry', retail: 'Sells beer', funds: 'In your funds' };
  function earningsHtml(d) {
    const e = d.earnings;
    if (!e || !(e.reports || []).length) {
      return `${sub('earnings')}<div class="empty">Earnings show up after the markets robot's first run (about 6:25 AM and 4:40 PM).</div>`;
    }
    const mon = weekStart();
    const lastMon = addDays(mon, -7), nextMon = addDays(mon, 7);
    if (!earnView) earnView = e.reports.some((r) => r.date >= mon && r.date <= addDays(mon, 6)) ? 'this' : 'last';
    const win = earnView === 'last' ? [lastMon, addDays(lastMon, 6)] : earnView === 'next' ? [nextMon, addDays(nextMon, 6)] : [mon, addDays(mon, 6)];
    const thisLabel = mon <= todayStr() ? 'This week' : 'Next week';
    const nextLabel = mon <= todayStr() ? 'Next week' : 'Week after';
    const lastLabel = mon <= todayStr() ? 'Last week' : 'This week';
    let list = e.reports.filter((r) => r.date >= win[0] && r.date <= win[1]);
    if (earnFilter !== 'all') list = list.filter((r) => (earnFilter === 'industry' ? ['industry', 'retail'].includes(r.flag) : r.flag === 'funds'));
    const byDay = {};
    for (const r of list) (byDay[r.date] = byDay[r.date] || []).push(r);
    const row = (r) => {
      const res = r.result ? `<span class="ern-res ${r.result}">${r.result === 'beat' ? 'Beat' : r.result === 'missed' ? 'Missed' : 'Matched'}</span>` : '';
      return `<li class="ern${r.flag ? ` f-${r.flag}` : ''}">
        <div class="ern-main"><b>${esc(r.name)}</b> <span class="muted">${esc(r.symbol)}</span>
          ${r.flag ? `<span class="ern-flag">${esc(FLAGS[r.flag])}</span>` : ''}
          <div class="ern-meta">${r.hour === 'bmo' ? 'Before the open' : r.hour === 'amc' ? 'After the close' : 'Time not set'}${r.cap ? ` · worth ${esc(big(r.cap * 1e9))}` : ''}</div></div>
        <div class="ern-num">${r.eps !== null && r.eps !== undefined
          ? `${res}<small>EPS ${esc(money(r.eps))} vs ${esc(money(r.eps_est))}</small>${r.rev ? `<small>Sales ${esc(big(r.rev))}</small>` : ''}`
          : `<small>EPS est. ${esc(money(r.eps_est))}</small>${r.rev_est ? `<small>Sales est. ${esc(big(r.rev_est))}</small>` : ''}`}</div>
        <a class="ern-link" href="https://finance.yahoo.com/quote/${encodeURIComponent(r.symbol.replace('.', '-'))}" target="_blank" rel="noopener" aria-label="${esc(r.name)} on Yahoo Finance">›</a>
      </li>`;
    };
    const days = Object.keys(byDay).sort().map((ds) => `<h3 class="fc-month">${esc(dayName(ds))}</h3><ul class="ern-list">${byDay[ds].map(row).join('')}</ul>`).join('');
    const views = [['last', lastLabel], ['this', thisLabel], ['next', nextLabel]];
    const filters = [['all', 'All big companies'], ['industry', 'Beverage & retail'], ['funds', 'In your funds']];
    return `${sub('earnings')}
      <section class="section"><div class="sc label">Earnings</div>
        <div class="seg mk-seg" role="group" aria-label="Week">${views.map(([k, n]) => `<button type="button" data-mk-earn="${k}" aria-pressed="${earnView === k}">${n}</button>`).join('')}</div>
        <div class="sb-leagues" role="group" aria-label="Filter">${filters.map(([k, n]) => `<a href="#markets/earnings" data-mk-efilter="${k}"${earnFilter === k ? ' aria-current="true"' : ''}>${n}</a>`).join('')}</div>
        ${days || `<div class="empty">No ${earnFilter === 'all' ? 'big' : 'matching'} companies report ${earnView === 'last' ? 'that' : 'this'} week.</div>`}
        <p class="mk-why">Companies report their profit per share (EPS) each quarter. "Beat" means it came in above what Wall Street expected, which usually lifts the stock. Shown: companies worth $15 billion or more, plus every beverage company and big beer retailer.</p>
        <p class="bo-src">Earnings calendar from Finnhub. Dates can move; the company's own announcement is final.</p>
      </section>
      ${updated(d)}`;
  }

  // ======================================================================== Tools
  function calcHtml(d) {
    const hs = d.holdings || [];
    const c = { start: 10000, monthly: 500, years: 20, fund: hs[0] ? hs[0].symbol : 'custom', rate: 7, ...getJSON(CALC, {}) };
    const fundRate = (s) => { const h = hs.find((x) => x.symbol === s); return h && h.ret ? (h.ret.y10a ?? h.ret.y5a ?? null) : null; };
    const rate = c.fund === 'custom' ? Number(c.rate) : (fundRate(c.fund) ?? Number(c.rate));
    const grow = (r) => {
      let v = Number(c.start) || 0;
      const m = Math.max(0, Math.min(60, Number(c.years) || 0)) * 12;
      const mr = Math.pow(1 + r / 100, 1 / 12) - 1;
      const path = [v];
      for (let i = 1; i <= m; i++) { v = v * (1 + mr) + (Number(c.monthly) || 0); if (i % 12 === 0) path.push(v); }
      return { v, path };
    };
    const main = grow(rate), low = grow(Math.max(0, rate - 3));
    const put = (Number(c.start) || 0) + (Number(c.monthly) || 0) * 12 * (Number(c.years) || 0);
    const maxV = Math.max(...main.path, 1);
    const bars = main.path.map((v, i) => {
      const contrib = (Number(c.start) || 0) + (Number(c.monthly) || 0) * 12 * i;
      return `<div class="cb" title="Year ${i}: ${esc(money(v, 0))}"><i class="cb-g" style="height:${((v / maxV) * 100).toFixed(1)}%"></i><i class="cb-c" style="height:${((Math.min(contrib, v) / maxV) * 100).toFixed(1)}%"></i></div>`;
    }).join('');
    const opts = [...hs.map((h) => [h.symbol, `${h.symbol} (${fundRate(h.symbol) !== null ? `${fundRate(h.symbol).toFixed(1)}% a year, last ${h.ret.y10a !== null && h.ret.y10a !== undefined ? 10 : 5} yrs` : 'no history'})`]), ['custom', 'My own rate']];
    return `<section class="section mk-tool" id="mk-calc"><h2 class="sc label">What If Calculator</h2>
      <p class="mk-why">See what steady investing could grow to, using a fund's own 10-year average return (dividends reinvested).</p>
      <div class="calc-grid">
        <label>Start with<input type="number" inputmode="decimal" min="0" step="100" value="${esc(c.start)}" data-mk-calc="start"></label>
        <label>Add each month<input type="number" inputmode="decimal" min="0" step="50" value="${esc(c.monthly)}" data-mk-calc="monthly"></label>
        <label>For (years)<input type="number" inputmode="numeric" min="1" max="60" step="1" value="${esc(c.years)}" data-mk-calc="years"></label>
        <label>Growth rate<select data-mk-calc="fund">${opts.map(([k, n]) => `<option value="${esc(k)}"${c.fund === k ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
        ${c.fund === 'custom' ? `<label>My rate (% a year)<input type="number" inputmode="decimal" min="0" max="30" step="0.5" value="${esc(c.rate)}" data-mk-calc="rate"></label>` : ''}
      </div>
      <div class="calc-out">
        <div><small>You'd put in</small><b>${esc(money(put, 0))}</b></div>
        <div><small>At ${esc(rate.toFixed(1))}% a year</small><b class="up">${esc(money(main.v, 0))}</b></div>
        <div><small>At a cautious ${esc(Math.max(0, rate - 3).toFixed(1))}%</small><b>${esc(money(low.v, 0))}</b></div>
      </div>
      <div class="calc-bars" aria-hidden="true">${bars}</div>
      <div class="mk-key"><span class="k-c">What you put in</span><span class="k-g">Growth</span></div>
      <p class="mk-cap muted">Before taxes and inflation. Markets don't rise in a straight line, and past returns don't promise future ones.</p>
    </section>`;
  }

  function lookupHtml() {
    const watch = getJSON(WATCH, []);
    let body = '';
    if (look && look.res) {
      const res = look.res;
      const m = res.meta || {};
      const q = (res.indicators && res.indicators.quote && res.indicators.quote[0]) || {};
      const ts = res.timestamp || [];
      const pts = ts.map((t, i) => [t, (q.close || [])[i]]).filter(([, c]) => typeof c === 'number');
      const p = m.regularMarketPrice;
      const prevDay = pts.length > 1 ? (new Date(pts[pts.length - 1][0] * 1000).toDateString() === new Date((m.regularMarketTime || 0) * 1000).toDateString() ? pts[pts.length - 2][1] : pts[pts.length - 1][1]) : null;
      const first = pts.length ? pts[0][1] : null;
      const divs = Object.values((res.events && res.events.dividends) || {});
      const yearAgo = Date.now() / 1000 - 365 * 86400;
      const ttm = divs.filter((x) => x.date >= yearAgo).reduce((t, x) => t + (x.amount || 0), 0);
      const on = watch.includes(m.symbol);
      const ranges = [['1mo', '1M'], ['6mo', '6M'], ['ytd', 'YTD'], ['1y', '1Y'], ['5y', '5Y']];
      body = `<article class="mk-look">
        <div class="mk-hhead"><div><h3>${esc(m.symbol)}</h3><div class="mk-hname">${esc(m.longName || m.shortName || '')}${m.fullExchangeName ? ` · ${esc(m.fullExchangeName)}` : ''}</div></div>
          <div class="mk-hprice"><b>${esc(price(p))}${m.currency && m.currency !== 'USD' ? ` <small>${esc(m.currency)}</small>` : ''}</b>${prevDay ? `<small class="${p >= prevDay ? 'up' : 'down'}">${arrow(p - prevDay)} ${esc(Math.abs(((p / prevDay) - 1) * 100).toFixed(2))}% today</small>` : ''}</div></div>
        <div class="seg mk-seg" role="group" aria-label="Chart range">${ranges.map(([k, n]) => `<button type="button" data-mk-lrange="${k}" aria-pressed="${look.range === k}">${n}</button>`).join('')}</div>
        ${lineChart(pts.map((x) => x[1]), { times: pts.map((x) => x[0]) })}
        <div class="mk-rets"><div><small>Over this range</small>${pct(first ? ((p / first) - 1) * 100 : null)}</div>
          ${ttm && p ? `<div><small>Dividend yield</small><b>${esc(((ttm / p) * 100).toFixed(2))}%</b></div>` : ''}</div>
        ${rangeBar(m.fiftyTwoWeekLow ?? null, m.fiftyTwoWeekHigh ?? null, p)}
        <div class="fc-actions">
          <button type="button" class="btn small${on ? ' on' : ''}" data-mk-watch="${esc(m.symbol)}" aria-pressed="${on}">${on ? '★ Watching' : '☆ Watch'}</button>
          <button type="button" class="btn small" data-mk-hold="${esc(m.symbol)}">+ Add to My Holdings</button>
          <a class="btn small" href="https://finance.yahoo.com/quote/${encodeURIComponent(m.symbol)}" target="_blank" rel="noopener">Yahoo Finance →</a>
        </div>
      </article>`;
    } else if (look && look.error) body = `<p class="muted">${esc(look.error)}</p>`;
    else if (look && look.loading) body = '<p class="muted">Looking it up…</p>';
    const results = look && look.results ? `<ul class="mk-results">${look.results.map((r) => `<li><button type="button" data-mk-pick="${esc(r.symbol)}"><b>${esc(r.symbol)}</b> ${esc(r.longname || r.shortname || '')} <span class="muted">${esc(r.typeDisp || '')}${r.exchDisp ? ` · ${esc(r.exchDisp)}` : ''}</span></button></li>`).join('')}</ul>` : '';
    return `<section class="section mk-tool" id="mk-lookup"><h2 class="sc label">Look Up a Stock or Fund</h2>
      <form class="mk-search" data-mk-search><input type="search" name="q" placeholder="A ticker or name, e.g. SAM or Boston Beer" autocomplete="off" autocapitalize="characters" enterkeyhint="search" value="${esc((look && look.q) || '')}" aria-label="Ticker or company name"><button type="submit" class="btn">Look up</button></form>
      ${results}${body}
      ${watch.length ? `<h3 class="fc-month">Watching</h3><div class="mk-chips">${watch.map((s) => `<button type="button" class="btn small" data-mk-pick="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : ''}
    </section>`;
  }

  function quickPicks() {
    const picks = [['STZ', 'Constellation'], ['BUD', 'AB InBev'], ['TAP', 'Molson Coors'], ['SAM', 'Boston Beer'], ['DEO', 'Diageo'], ['BF-B', 'Brown-Forman'], ['MNST', 'Monster'], ['CELH', 'Celsius']];
    return `<section class="section mk-tool"><h2 class="sc label">Your Industry at a Glance</h2>
      <p class="mk-why">Tap one for its chart.</p>
      <div class="mk-chips">${picks.map(([s, n]) => `<button type="button" class="btn small" data-mk-pick="${s}">${esc(n)} <span class="muted">${s}</span></button>`).join('')}</div></section>`;
  }

  function toolsHtml(d) {
    return `${sub('tools')}${lookupHtml()}${quickPicks()}${calcHtml(d)}${updated(d)}`;
  }

  async function lookUp(sym, r = (look && look.range) || '1y') {
    look = { ...(look || {}), symbol: sym, range: r, loading: true, res: null, error: null, results: null };
    paint();
    try {
      const j = await (await fetch(`/api/markets/chart?symbol=${encodeURIComponent(sym)}&range=${r}`)).json();
      const res = j.chart && j.chart.result && j.chart.result[0];
      look = { ...look, loading: false, res: res || null, error: res ? null : `Couldn't find ${sym}. Try the company's name.` };
    } catch {
      look = { ...look, loading: false, error: 'The lookup needs a connection. Try again in a moment.' };
    }
    paint();
    // Bring the result into view, below the sticky tab bar.
    const el = document.getElementById('mk-lookup');
    const bar = document.querySelector('.tabs');
    if (el && location.hash === '#markets/tools') {
      window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - (bar ? bar.offsetHeight : 0) - 8, behavior: 'smooth' });
    }
  }
  async function search(q) {
    q = q.trim();
    if (!q) return;
    // A plain ticker goes straight to its chart; anything else is a name search.
    if (/^[\^A-Za-z0-9.=-]{1,6}$/.test(q) && !/\s/.test(q)) {
      look = { q, range: (look && look.range) || '1y' };
      await lookUp(q.toUpperCase());
      if (look.res) return;
    }
    look = { ...(look || {}), q, loading: true, res: null, results: null, error: null };
    paint();
    try {
      const j = await (await fetch(`/api/markets/search?q=${encodeURIComponent(q)}`)).json();
      const results = (j.quotes || []).filter((x) => x.symbol && ['EQUITY', 'ETF', 'MUTUALFUND', 'INDEX'].includes(x.quoteType)).slice(0, 6);
      look = { ...look, loading: false, results, error: results.length ? null : `Nothing found for "${q}".` };
    } catch {
      look = { ...look, loading: false, error: 'The lookup needs a connection. Try again in a moment.' };
    }
    paint();
  }

  // ======================================================================== routing
  let view = null, page = null;
  async function show(v, which, force) {
    view = v; page = which;
    if (!data) view.innerHTML = `${sub(which)}<p class="muted">Loading…</p>`;
    else paint();
    // Holdings news borrows stories from the Markets feed; fetch it once if this phone has none.
    if (!A().store.get('bd-feed-markets', null)) {
      fetch('/api/feed?tab=markets').then((r) => r.json()).then((f) => { A().store.set('bd-feed-markets', f); if (view && location.hash.startsWith('#markets/')) paint(); }).catch(() => {});
    }
    await Promise.all([load(force), loadLive(force)]);
    if (location.hash === `#markets/${which}`) paint();
  }
  function paint() {
    if (!view || !location.hash.startsWith('#markets/')) return;
    const d = data || {};
    const y = window.scrollY;
    const focus = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset : null;
    view.innerHTML = page === 'holdings' ? holdingsHtml(d) : page === 'board' ? boardHtml(d) : page === 'week' ? weekHtml(d)
      : page === 'earnings' ? earningsHtml(d) : toolsHtml(d);
    window.scrollTo(0, y);
    // Slide the sub-tab row so the current page's name isn't cut off at the edge.
    const nav = view.querySelector('.subtabs'), cur = nav && nav.querySelector('[aria-current]');
    if (cur) nav.scrollLeft = Math.max(0, cur.offsetLeft - (nav.clientWidth - cur.offsetWidth) / 2);
    // Keep the keyboard on the box being typed in.
    if (focus && (focus.mkCalc || focus.mkShares)) {
      const el = view.querySelector(focus.mkCalc ? `[data-mk-calc="${focus.mkCalc}"]` : `[data-mk-shares="${focus.mkShares}"]`);
      if (el) { el.focus({ preventScroll: true }); try { const n = el.value.length; el.setSelectionRange(n, n); } catch { /* number inputs */ } }
    }
  }

  document.addEventListener('click', (e) => {
    if (!location.hash.startsWith('#markets/')) return;
    const t = e.target;
    const rg = t.closest('[data-mk-range]');
    if (rg) { range = rg.dataset.mkRange; paint(); return; }
    const row = t.closest('[data-mk-row]');
    if (row) { openRow = openRow === row.dataset.mkRow ? null : row.dataset.mkRow; paint(); return; }
    const sp = t.closest('[data-mk-secp]');
    if (sp) { secPeriod = sp.dataset.mkSecp; paint(); return; }
    const sc = t.closest('[data-mk-sec]');
    if (sc) { secOpen = secOpen === sc.dataset.mkSec ? null : sc.dataset.mkSec; paint(); return; }
    const ev = t.closest('[data-mk-earn]');
    if (ev) { earnView = ev.dataset.mkEarn; paint(); return; }
    const ef = t.closest('[data-mk-efilter]');
    if (ef) { e.preventDefault(); earnFilter = ef.dataset.mkEfilter; paint(); return; }
    const pk = t.closest('[data-mk-pick]');
    if (pk) { lookUp(pk.dataset.mkPick); return; }
    const lr = t.closest('[data-mk-lrange]');
    if (lr && look) { lookUp(look.symbol, lr.dataset.mkLrange); return; }
    const w = t.closest('[data-mk-watch]');
    if (w) {
      const list = getJSON(WATCH, []);
      const s = w.dataset.mkWatch;
      setJSON(WATCH, list.includes(s) ? list.filter((x) => x !== s) : [...list, s].slice(-20));
      A().toast(list.includes(s) ? 'Removed from Watching' : 'Added to Watching (kept on this phone)');
      paint();
      return;
    }
    const h = t.closest('[data-mk-hold]');
    if (h) {
      A().post('/api/watchlists', { kind: 'holding', value: h.dataset.mkHold })
        .then(() => A().toast(`${h.dataset.mkHold} added to My Holdings. Its page fills in after the next markets update.`))
        .catch(() => A().toast('Couldn\'t add it. Check your connection.'));
    }
  });
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-mk-search]');
    if (!f) return;
    e.preventDefault();
    const inp = f.querySelector('input');
    if (inp) inp.blur();
    search(new FormData(f).get('q') || '');
  });
  // Typing in a box: save it, and redraw once the person pauses (so the keyboard isn't jumpy).
  let typing = null;
  document.addEventListener('input', (e) => {
    const s = e.target.closest('[data-mk-shares]');
    const c = e.target.closest('[data-mk-calc]');
    if (!s && !c) return;
    if (s) {
      const all = shares();
      const v = parseFloat(s.value);
      if (v > 0) all[s.dataset.mkShares] = v; else delete all[s.dataset.mkShares];
      setJSON(SHARES, all);
    } else {
      const all = getJSON(CALC, {});
      all[c.dataset.mkCalc] = c.tagName === 'SELECT' ? c.value : c.value === '' ? '' : Number(c.value);
      setJSON(CALC, all);
    }
    clearTimeout(typing);
    typing = setTimeout(paint, c && c.tagName === 'SELECT' ? 0 : 700);
  });

  window.BDMarkets = { show };
})();

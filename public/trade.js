// Barnaba Daily: The Trade's Opportunities and Calendar pages. Plain JavaScript, no build step.
// Uses the app's own helpers (window.BDApp) for links, saving, sharing and tap logging.
(() => {
  'use strict';

  const A = () => window.BDApp;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sub = (on) => `<nav class="subtabs four" aria-label="The Trade">${[['desk', 'Dashboard', '#trade'], ['opps', 'Opportunities', '#trade/opps'],
    ['calendar', 'Calendar', '#trade/calendar'], ['events', 'Events', '#trade/events']].map(([k, n, h]) => `<a href="${h}"${k === on ? ' aria-current="page"' : ''}>${n}</a>`).join('')}</nav>`;

  let settings = null; // { weights, factors, calendar } from the Worker
  async function loadSettings(force) {
    if (settings && !force) return settings;
    try {
      settings = await (await fetch('/api/trade/settings', { cache: 'no-store' })).json();
      localStorage.setItem('bd-trade-settings', JSON.stringify(settings));
    } catch {
      try { settings = JSON.parse(localStorage.getItem('bd-trade-settings')); } catch { settings = null; }
    }
    return settings || { weights: {}, factors: [], calendar: {} };
  }
  async function saveSettings(patch) {
    const r = await A().post('/api/trade/settings', patch);
    settings = { ...settings, ...r };
    localStorage.setItem('bd-trade-settings', JSON.stringify(settings));
    return r;
  }

  // ======================================================================== Opportunities
  let oppData = null, oppType = 'all';

  function score(o, weights) {
    let got = 0, known = 0, total = 0;
    for (const f of settings.factors) {
      const w = weights[f.key] ?? f.default;
      total += w;
      const v = o.scores ? o.scores[f.key] : null;
      if (v === null || v === undefined) continue;
      known += w;
      got += w * ((v - 1) / 4);
    }
    return known ? { score: Math.round((got / known) * 100), coverage: known / (total || 1) } : { score: null, coverage: 0 };
  }

  function oppCard(o) {
    A().remember(o);
    const f = settings.factors.map((x) => {
      const v = o.scores ? o.scores[x.key] : null;
      return `<div class="fx"><span class="fl">${esc(x.label)} <small>${esc(settings.weights[x.key] ?? x.default)}%</small></span>
        <span class="fv">${v ? `<span class="fbar"><i style="width:${v * 20}%"></i></span><b>${v}</b>/5` : '<span class="muted">no basis in the story</span>'}</span></div>`;
    }).join('');
    const sc = o.score === null ? '–' : o.score;
    const lvl = o.score === null ? '' : o.score >= 70 ? ' hi' : o.score >= 50 ? ' mid' : '';
    return `<article class="opp">
      <div class="opp-top"><div class="opp-score${lvl}" aria-label="Score ${esc(sc)} out of 100"><b>${esc(sc)}</b><small>score</small></div>
        <div class="opp-head"><div class="sc label">${esc(o.typeLabel)}</div>
          <h3>${o.brand ? esc(o.brand) : A().link(o, esc(o.title))}</h3>
          ${o.brand ? `<div class="opp-story">${A().link(o, esc(o.title))}</div>` : ''}</div></div>
      ${o.note ? `<p class="tp">Next step: ${esc(o.note)}</p>` : ''}
      <div class="meta"><span class="byline">${o.source ? `<b>${esc(o.source)}</b> · ` : ''}${esc(A().ago(o.published_at))}
        · based on ${Math.round(o.coverage * 100)}% of the weights</span>${A().actions(o)}</div>
      <details class="opp-why"><summary>Why this score</summary>${f}
        <p class="wxd-note">The AI rates each factor from the story alone and leaves a factor blank when the story says nothing about it.
        The score counts only the factors it could rate. Treat it as a first read, not a verdict.</p></details>
      ${(o.more || []).length ? `<details class="opp-why"><summary>${o.more.length} more about ${esc(o.brand || 'this')}</summary>
        ${o.more.map((m) => { A().remember(m); return `<div class="ti"><h3>${A().link(m, esc(m.title))}</h3></div>`; }).join('')}</details>` : ''}
    </article>`;
  }

  function weightsForm() {
    const w = settings.weights || {};
    const total = settings.factors.reduce((t, f) => t + (w[f.key] ?? f.default), 0);
    return `<details class="tdash-box opp-weights"><summary class="sc label">Adjust the score weights</summary>
      <form data-opp-weights>
        ${settings.factors.map((f) => `<label class="wrow"><span>${esc(f.label)}</span>
          <input type="number" inputmode="numeric" min="0" max="100" step="1" name="${esc(f.key)}" value="${esc(w[f.key] ?? f.default)}"> %</label>`).join('')}
        <p class="muted">Total: <b data-opp-total>${total}</b>% (scores are scaled, so the total needn't be exactly 100).</p>
        <div class="btn-row"><button class="btn" type="submit">Save weights</button><button class="btn" type="button" data-opp-reset>Back to the defaults</button></div>
      </form></details>`;
  }

  // ======================================================================== News weights (on the dashboard)
  function newsForm() {
    const w = settings.news || {};
    const list = settings.coverage || [];
    const total = list.reduce((t, c) => t + (w[c.key] ?? c.default), 0);
    return `<p class="tdash-sub">How much each part of the business counts when the Trade tab and this dashboard put stories in order.
      A heavily weighted area moves its stories up; a light one moves them down, though a big story still shows.</p>
      <form data-news-weights>
        ${list.map((c) => `<label class="wrow"><span>${esc(c.label)}</span>
          <input type="number" inputmode="numeric" min="0" max="100" step="1" name="${esc(c.key)}" value="${esc(w[c.key] ?? c.default)}"> %</label>`).join('')}
        <p class="muted">Total: <b data-opp-total>${total}</b>% (read as shares, so the total needn't be exactly 100).</p>
        <div class="btn-row"><button class="btn" type="submit">Save weights</button><button class="btn" type="button" data-news-reset>Back to the defaults</button></div>
      </form>`;
  }
  async function openNews(box) {
    const el = box.querySelector('[data-news-form]');
    await loadSettings(true);
    if (!settings || !settings.coverage) { el.innerHTML = '<p class="muted">Couldn’t load the weights. Try again when online.</p>'; return; }
    el.innerHTML = newsForm();
  }
  function saveNews(news, msg) {
    saveSettings({ news }).then(() => {
      A().toast(msg);
      const box = document.querySelector('[data-news-box] [data-news-form]');
      if (box) box.innerHTML = newsForm();
      if (A().refreshTab) A().refreshTab();
    }).catch(() => A().toast('Couldn’t save. Try again when online.'));
  }
  document.addEventListener('toggle', (e) => {
    const box = e.target;
    if (box.matches && box.matches('[data-news-box]') && box.open) openNews(box);
  }, true);

  function drawOpps(view) {
    const list = (oppData.opportunities || []).map((o) => ({ ...o, ...score(o, settings.weights || {}) }))
      .sort((a, b) => ((b.score ?? 30) * (0.6 + 0.4 * b.coverage)) - ((a.score ?? 30) * (0.6 + 0.4 * a.coverage)));
    const types = Object.entries(oppData.types || {}).filter(([k]) => list.some((o) => o.type === k));
    const shown = oppType === 'all' ? list : list.filter((o) => o.type === oppType);
    view.innerHTML = `${sub('opps')}
      <p class="tdash-sub" style="margin-top:12px">Possible new suppliers spotted in the trade news over the last 30 days, scored on your eight factors.</p>
      <div class="wxd-legend" role="group" aria-label="Kind of opportunity">
        <button type="button" class="chip${oppType === 'all' ? ' on' : ''}" data-opp-type="all">All (${list.length})</button>
        ${types.map(([k, n]) => `<button type="button" class="chip${oppType === k ? ' on' : ''}" data-opp-type="${esc(k)}">${esc(n)} (${list.filter((o) => o.type === k).length})</button>`).join('')}
      </div>
      ${shown.length ? shown.map(oppCard).join('') : '<p class="muted">None yet. The AI scores new trade stories every 30 minutes.</p>'}
      ${weightsForm()}`;
  }

  async function showOpps(view) {
    view.innerHTML = `${sub('opps')}<div class="skeleton"><div style="height:200px"></div></div>`;
    try {
      const [d] = await Promise.all([fetch('/api/trade/opps').then((r) => r.json()), loadSettings()]);
      oppData = d;
      localStorage.setItem('bd-trade-opps', JSON.stringify(d));
    } catch {
      try { oppData = JSON.parse(localStorage.getItem('bd-trade-opps')); } catch { oppData = null; }
      await loadSettings();
    }
    if (!oppData) { view.innerHTML = `${sub('opps')}<p class="muted">Couldn’t load opportunities. Pull down to try again.</p>`; return; }
    drawOpps(view);
  }

  // ======================================================================== Calendar
  // Dates are rules, so the calendar rolls forward on its own every year. Lead times and windows are starting
  // points for a beer distributor; every one can be changed on the page and is saved for you.
  const nth = (y, m, dow, n) => { const d = new Date(y, m, 1); d.setDate(1 + ((dow - d.getDay() + 7) % 7) + (n - 1) * 7); return d; };
  const last = (y, m, dow) => { const d = new Date(y, m + 1, 0); d.setDate(d.getDate() - ((d.getDay() - dow + 7) % 7)); return d; };
  const day = (y, m, d) => new Date(y, m, d);
  const add = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const superBowl = (y) => nth(y, 1, 0, 2);

  // kind: event (an occasion) or season (a seasonal product). start/end: the event days, or the shelf window.
  // promo: for events, how many days before the event it should be in market. lead: supplier lead time in days.
  const ITEMS = [
    { id: 'dry-jan', name: 'Dry January', kind: 'event', start: (y) => day(y, 0, 1), end: (y) => day(y, 0, 31), promo: 21, lead: 45, note: 'N/A beer, N/A spirits and low-ABV' },
    { id: 'nfl-playoffs', name: 'NFL playoffs', kind: 'event', start: (y) => add(superBowl(y), -29), end: (y) => add(superBowl(y), -14), promo: 14, lead: 45 },
    { id: 'super-bowl', name: 'Super Bowl', kind: 'event', start: superBowl, promo: 21, lead: 45 },
    { id: 'valentines', name: "Valentine's Day", kind: 'event', start: (y) => day(y, 1, 14), promo: 14, lead: 45 },
    { id: 'march-madness', name: 'March Madness', kind: 'event', start: (y) => add(nth(y, 3, 6, 1), -20), end: (y) => add(nth(y, 3, 6, 1), 2), promo: 14, lead: 45 },
    { id: 'st-patricks', name: "St. Patrick's Day", kind: 'event', start: (y) => day(y, 2, 17), promo: 21, lead: 60 },
    { id: 'mlb-opening', name: 'MLB Opening Day', kind: 'event', start: (y) => last(y, 2, 4), promo: 14, lead: 45, note: 'Date is approximate; check the schedule' },
    { id: 'cinco', name: 'Cinco de Mayo', kind: 'event', start: (y) => day(y, 4, 5), promo: 21, lead: 90 },
    { id: 'derby', name: 'Kentucky Derby', kind: 'event', start: (y) => nth(y, 4, 6, 1), promo: 14, lead: 45 },
    { id: 'memorial', name: 'Memorial Day', kind: 'event', start: (y) => last(y, 4, 1), promo: 21, lead: 45 },
    { id: 'fathers', name: "Father's Day", kind: 'event', start: (y) => nth(y, 5, 0, 3), promo: 14, lead: 45 },
    { id: 'july4', name: 'Fourth of July', kind: 'event', start: (y) => day(y, 6, 4), promo: 21, lead: 45 },
    { id: 'labor', name: 'Labor Day', kind: 'event', start: (y) => nth(y, 8, 1, 1), promo: 21, lead: 45 },
    { id: 'oktoberfest', name: 'Oktoberfest', kind: 'event', start: (y) => { const d = day(y, 8, 16); return add(d, (6 - d.getDay() + 7) % 7); },
      end: (y) => { const d = nth(y, 9, 0, 1); return d.getDate() < 3 ? day(y, 9, 3) : d; }, promo: 21, lead: 90 },
    { id: 'football', name: 'Football season', kind: 'event', start: (y) => last(y, 7, 6), end: (y) => add(nth(y + 1, 0, 1, 1), 0), promo: 21, lead: 45 },
    { id: 'halloween', name: 'Halloween', kind: 'event', start: (y) => day(y, 9, 31), promo: 21, lead: 45 },
    { id: 'thanksgiving', name: 'Thanksgiving', kind: 'event', start: (y) => nth(y, 10, 4, 4), promo: 21, lead: 45 },
    { id: 'christmas', name: 'Christmas', kind: 'event', start: (y) => day(y, 11, 25), promo: 28, lead: 60 },
    { id: 'nye', name: "New Year's Eve", kind: 'event', start: (y) => day(y, 11, 31), promo: 14, lead: 45 },

    { id: 'maibock', name: 'Maibock', kind: 'season', start: (y) => day(y, 3, 1), end: (y) => day(y, 4, 31), lead: 60 },
    { id: 'spring', name: 'Spring seasonals', kind: 'season', start: (y) => day(y, 1, 15), end: (y) => day(y, 3, 30), lead: 45 },
    { id: 'summer-ales', name: 'Summer ales', kind: 'season', start: (y) => day(y, 3, 15), end: (y) => day(y, 7, 15), lead: 45 },
    { id: 'mex-lager', name: 'Mexican lagers', kind: 'season', start: (y) => day(y, 3, 1), end: (y) => day(y, 8, 15), lead: 120, note: 'Imports: long lead time' },
    { id: 'fruit', name: 'Fruit beer', kind: 'season', start: (y) => day(y, 4, 1), end: (y) => day(y, 7, 31), lead: 45 },
    { id: 'summer-rtd', name: 'Summer RTDs', kind: 'season', start: (y) => day(y, 3, 1), end: (y) => day(y, 8, 7), lead: 45 },
    { id: 'okt-beer', name: 'Oktoberfest beers', kind: 'season', start: (y) => day(y, 7, 1), end: (y) => day(y, 9, 15), lead: 90, note: 'German imports need the longer lead time' },
    { id: 'pumpkin', name: 'Pumpkin beer', kind: 'season', start: (y) => day(y, 7, 1), end: (y) => day(y, 9, 31), lead: 60 },
    { id: 'harvest', name: 'Harvest ales', kind: 'season', start: (y) => day(y, 8, 1), end: (y) => day(y, 10, 15), lead: 45 },
    { id: 'winter', name: 'Winter warmers', kind: 'season', start: (y) => day(y, 10, 1), end: (y) => day(y + 1, 0, 15), lead: 60 },
    { id: 'xmas-beer', name: 'Christmas beer', kind: 'season', start: (y) => day(y, 10, 1), end: (y) => day(y, 11, 31), lead: 60 },
    { id: 'belgian', name: 'Belgian holiday releases', kind: 'season', start: (y) => day(y, 10, 1), end: (y) => day(y, 11, 31), lead: 120, note: 'Imports: long lead time' },
    { id: 'barrel', name: 'Barrel-aged releases', kind: 'season', start: (y) => day(y, 10, 1), end: (y) => day(y + 1, 0, 31), lead: 60 },
  ];

  const mmdd = (d) => `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fromMmdd = (y, s) => { const [m, d] = s.split('-').map(Number); return day(y, m - 1, d); };
  const fmt = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const fmtW = (d) => d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

  // One year's plan for an item, with your changes applied.
  function plan(item, y) {
    const o = (settings.calendar || {})[item.id] || {};
    const lead = Number.isFinite(o.lead) ? o.lead : item.lead;
    let start = item.start(y), end = item.end ? item.end(y) : item.start(y);
    if (o.start) start = fromMmdd(y, o.start);
    if (o.end) { end = fromMmdd(y, o.end); if (end < start) end = fromMmdd(y + 1, o.end); }
    const promo = Number.isFinite(o.promo) ? o.promo : item.promo || 0;
    const inMarket = item.kind === 'season' ? start : add(start, -promo);
    const arrival = add(inMarket, -14);
    const preorder = add(arrival, -lead);
    const planning = add(preorder, -30);
    const present = [add(inMarket, -70), add(inMarket, -28)];
    const sellThrough = item.kind === 'season' ? add(end, -7) : end;
    const closeout = item.kind === 'season' ? add(sellThrough, -21) : add(sellThrough, -7);
    return { item, y, start, end, lead, promo, inMarket, arrival, preorder, planning, present, sellThrough, closeout, notes: o.notes || '',
      steps: [
        ['planning', 'Start planning', planning],
        ['preorder', 'Supplier preorder deadline', preorder],
        ['present', 'Present to retailers (window opens)', present[0]],
        ['present-end', 'Retailer presentation window closes', present[1]],
        ['arrival', 'Target warehouse arrival', arrival],
        ['market', item.kind === 'season' ? 'On shelf' : 'In market', inMarket],
        ...(item.kind === 'event' ? [['event', item.name, start]] : []),
        ['closeout', 'Closeout decision', closeout],
        ['sell', 'Desired sell-through', sellThrough],
      ] };
  }

  let calDays = 90, calKind = 'all';
  function drawCalendar(view) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const until = add(today, calDays);
    const plans = [];
    for (const it of ITEMS) {
      if (calKind !== 'all' && it.kind !== calKind) continue;
      for (const y of [today.getFullYear() - 1, today.getFullYear(), today.getFullYear() + 1]) {
        const p = plan(it, y);
        if (p.sellThrough < add(today, -3) || p.planning > until) continue;
        plans.push(p);
      }
    }
    // The to-do list: every step in the window, plus anything already due for an occasion that hasn't happened yet.
    const todo = [];
    for (const p of plans) {
      for (const [k, label, d] of p.steps) {
        const overdue = d < today && d >= add(today, -21) && ['planning', 'preorder', 'present', 'arrival'].includes(k) && p.inMarket > today;
        if ((d >= today && d <= until) || overdue) todo.push({ p, k, label, d, overdue });
      }
    }
    todo.sort((a, b) => a.d - b.d);
    let lastMonth = '';
    const rows = todo.map((t) => {
      const m = t.overdue ? 'Due now' : t.d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      const head = m !== lastMonth ? `<h3 class="cal-month">${esc(m)}</h3>` : '';
      lastMonth = m;
      return `${head}<div class="cal-row${t.overdue ? ' late' : ''} k-${t.k}"><span class="cd">${esc(fmtW(t.d))}</span>
        <span class="cl"><b>${esc(t.p.item.name)}</b> · ${esc(t.label)}</span></div>`;
    }).join('');

    plans.sort((a, b) => a.inMarket - b.inMarket);
    const cards = plans.filter((p) => p.inMarket <= add(until, 120) && p.sellThrough >= today).map((p) => {
      const key = `${p.item.id}:${p.y}`;
      const sd = p.item.kind === 'event' ? (p.end > p.start ? `${fmt(p.start)}–${fmt(p.end)}` : fmtW(p.start)) : `${fmt(p.start)}–${fmt(p.end)}`;
      return `<details class="cal-card" data-cal="${esc(key)}"><summary><span class="sc label">${p.item.kind === 'event' ? 'Occasion' : 'Seasonal'}</span>
          <b>${esc(p.item.name)} ${esc(p.y)}</b><span class="muted"> · ${esc(sd)}</span></summary>
        <table class="wxd-table cal-t"><tbody>
          <tr><th scope="row">Recommended planning date</th><td>${esc(fmtW(p.planning))}</td></tr>
          <tr><th scope="row">Supplier preorder deadline</th><td>${esc(fmtW(p.preorder))}</td></tr>
          <tr><th scope="row">Expected lead time</th><td>${esc(p.lead)} days</td></tr>
          <tr><th scope="row">Target warehouse arrival</th><td>${esc(fmtW(p.arrival))}</td></tr>
          <tr><th scope="row">Retailer presentation window</th><td>${esc(fmt(p.present[0]))} – ${esc(fmt(p.present[1]))}</td></tr>
          <tr><th scope="row">${p.item.kind === 'season' ? 'On shelf' : 'In market'}</th><td>${esc(fmtW(p.inMarket))}</td></tr>
          <tr><th scope="row">Desired sell-through</th><td>${esc(fmtW(p.sellThrough))}</td></tr>
          <tr><th scope="row">Closeout decision</th><td>${esc(fmtW(p.closeout))}</td></tr>
          <tr><th scope="row">Historical performance</th><td>${p.notes ? esc(p.notes) : '<span class="muted">Add your notes below.</span>'}</td></tr>
        </tbody></table>
        ${p.item.note ? `<p class="wxd-note">${esc(p.item.note)}.</p>` : ''}
        <form class="cal-edit" data-cal-edit="${esc(p.item.id)}">
          <div class="cal-fields">
            <label>${p.item.kind === 'season' ? 'On shelf' : 'Starts'} <input type="date" name="start" value="${esc(`${p.y}-${mmdd(p.start)}`)}"></label>
            ${p.item.kind === 'season' || p.item.end ? `<label>${p.item.kind === 'season' ? 'Off shelf' : 'Ends'} <input type="date" name="end" value="${esc(`${p.end.getFullYear()}-${mmdd(p.end)}`)}"></label>` : ''}
            <label>Lead time (days) <input type="number" min="0" max="365" name="lead" value="${esc(p.lead)}"></label>
            ${p.item.kind === 'event' ? `<label>In market (days before) <input type="number" min="0" max="120" name="promo" value="${esc(p.promo)}"></label>` : ''}
          </div>
          <label class="cal-notes">Notes and history (how it sold last time, what to change)
            <textarea name="notes" rows="3" maxlength="1000">${esc(p.notes)}</textarea></label>
          <div class="btn-row"><button class="btn small" type="submit">Save</button><button class="btn small" type="button" data-cal-reset="${esc(p.item.id)}">Use the standard dates</button></div>
          <p class="wxd-note">Dates you set here repeat every year. Planning, preorder, arrival, presentation and closeout dates follow from them.</p>
        </form></details>`;
    }).join('');

    view.innerHTML = `${sub('calendar')}
      <p class="tdash-sub" style="margin-top:12px">A rolling commercial calendar: what to plan, order and present, and when, so seasonal product arrives in time and sells through before it expires.</p>
      <div class="seg" role="tablist">${[30, 60, 90, 180].map((n) => `<button type="button" role="tab" data-cal-days="${n}" aria-selected="${calDays === n}">${n} days</button>`).join('')}</div>
      <div class="wxd-legend" role="group" aria-label="Show">${[['all', 'Everything'], ['event', 'Occasions'], ['season', 'Seasonal products']].map(([k, n]) =>
        `<button type="button" class="chip${calKind === k ? ' on' : ''}" data-cal-kind="${k}">${n}</button>`).join('')}</div>
      <section class="tdash-box"><h2 class="sc label">To Do · Next ${calDays} Days</h2>${rows || '<p class="muted">Nothing due in this window.</p>'}</section>
      <section class="tdash-box"><h2 class="sc label">Occasions & Seasonals</h2>
        <p class="tdash-sub">Tap one for its full plan, or to change its dates, lead time and notes.</p>${cards}</section>
      <p class="wxd-note">Standard rules: in market a few weeks before an occasion (on shelf on the first day for seasonals); warehouse arrival 2 weeks before that;
        preorder one lead time before arrival; start planning 30 days before the preorder deadline; present to retailers 10 to 4 weeks before it's in market;
        closeout decision 3 weeks before the sell-through date (1 week before an occasion). Lead times are starting points: imports 90–120 days, domestic 45–60.</p>`;
  }

  async function showCalendar(view) {
    view.innerHTML = `${sub('calendar')}<div class="skeleton"><div style="height:200px"></div></div>`;
    await loadSettings();
    drawCalendar(view);
  }


  // ======================================================================== Events (festivals to sponsor)
  const KIND_NAMES = { beer: 'Beer', rtd: 'RTD', spirits: 'Spirits', wine: 'Wine', food: 'Food',
    music: 'Music', arts: 'Arts', film: 'Film', gaming: 'Gaming', cultural: 'Cultural', community: 'Town & community' };
  const DRINK_KINDS = ['beer', 'rtd', 'spirits', 'wine', 'food'];
  const kindsOf = (f) => (f.kinds || '').split(',').filter(Boolean);
  const isLocal = (f) => !kindsOf(f).some((k) => DRINK_KINDS.includes(k)); // a local event that asks for sponsors or donations
  const STATUS = [['', 'New'], ['looking', 'Looking into it'], ['contacted', 'Contacted'], ['sponsoring', 'Sponsoring'], ['pass', 'Not for us']];
  const STATE_NAMES = { MD: 'Maryland', DC: 'DC', DE: 'Delaware' };
  let evData = null, evGroup = 'all', evKind = 'all', evState = 'all', evPass = false, evAsk = false;
  const isoDay = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

  function evWhen(f) {
    const s = isoDay(f.start_date);
    if (f.approx) return `${s.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })} (exact date not yet listed)`;
    if (!f.end_date) return fmtW(s);
    const e = isoDay(f.end_date);
    return s.getMonth() === e.getMonth() ? `${fmtW(s)}–${e.getDate()}` : `${fmtW(s)} – ${fmtW(e)}`;
  }
  function evAway(f) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = Math.round((isoDay(f.start_date) - today) / 864e5);
    if (days <= 0) return f.approx ? 'this month' : 'happening now';
    if (days < 14) return `in ${days} day${days === 1 ? '' : 's'}`;
    if (days < 70) return `in ${Math.round(days / 7)} weeks`;
    return `in about ${Math.round(days / 30.4)} months`;
  }

  function evCard(f) {
    const kinds = (f.kinds || '').split(',').filter(Boolean);
    const where = [f.venue, [f.town, STATE_NAMES[f.state] || f.state].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
    const st = STATUS.find(([k]) => k === (f.status || '')) || STATUS[0];
    const fresh = f.first_seen && Date.now() / 1000 - f.first_seen < 3 * 86400 && !f.status;
    return `<article class="fest${f.status === 'pass' ? ' passed' : ''}" data-fest="${esc(f.id)}">
      <div class="sc label">${isLocal(f) ? 'Local event · ' : ''}${kinds.map((k) => esc(KIND_NAMES[k] || k)).join(' · ') || 'Festival'}${fresh ? ' · <span class="fest-new">New</span>' : ''}</div>
      <h3><a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.name)}</a></h3>
      <div class="fest-when"><b>${esc(evWhen(f))}</b> <span class="muted">· ${esc(evAway(f))}</span></div>
      ${where ? `<div class="fest-where">${esc(where)}</div>` : ''}
      ${f.summary ? `<p class="tp">${esc(f.summary)}</p>` : ''}
      <div class="fest-meta">${[f.organizer ? `Organizer: <b>${esc(f.organizer)}</b>` : '', f.sponsors ? `<span class="fest-spons">Looking for ${esc(f.asks || 'sponsors or vendors')}</span>` : '',
        f.source && f.source !== f.organizer ? `<span class="muted">via ${esc(f.source)}</span>` : ''].filter(Boolean).join(' · ')}</div>
      <details class="opp-why fest-track"><summary>${f.status ? `Status: ${esc(st[1])}` : 'Track this one'}${f.notes ? ' · has notes' : ''}</summary>
        <form data-fest-edit="${esc(f.id)}">
          <div class="wxd-legend" role="group" aria-label="Status">${STATUS.map(([k, n]) =>
            `<button type="button" class="chip${(f.status || '') === k ? ' on' : ''}" data-fest-status="${esc(k)}">${esc(n)}</button>`).join('')}</div>
          <label class="cal-notes">Notes (contact, package, price, deadline)
            <textarea name="notes" rows="3" maxlength="1000">${esc(f.notes || '')}</textarea></label>
          <div class="btn-row"><button class="btn small" type="submit">Save notes</button>
            <button class="btn small" type="button" data-fest-share>Share</button></div>
        </form></details>
    </article>`;
  }

  function drawEvents(view) {
    const all = ((evData && evData.festivals) || []).slice().sort((a, b) => a.start_date.localeCompare(b.start_date));
    const inGroup = all.filter((f) => evGroup === 'all' || (evGroup === 'local') === isLocal(f));
    const kinds = Object.keys(KIND_NAMES).filter((k) => inGroup.some((f) => kindsOf(f).includes(k)));
    if (!kinds.includes(evKind)) evKind = 'all';
    const locals = all.filter(isLocal).length;
    const states = Object.keys(STATE_NAMES).filter((k) => all.some((f) => f.state === k));
    const passes = all.filter((f) => f.status === 'pass').length;
    const shown = inGroup.filter((f) => (evKind === 'all' || kindsOf(f).includes(evKind)) && (!evAsk || f.sponsors)
      && (evState === 'all' || f.state === evState) && (evPass || f.status !== 'pass'));
    const tracked = shown.filter((f) => ['looking', 'contacted', 'sponsoring'].includes(f.status));
    const byMonth = new Map();
    for (const f of shown) {
      const m = isoDay(f.start_date).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      if (!byMonth.has(m)) byMonth.set(m, []);
      byMonth.get(m).push(f);
    }
    const checked = evData && evData.checked_at ? new Date(evData.checked_at * 1000).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : null;
    view.innerHTML = `${sub('events')}
      <p class="tdash-sub" style="margin-top:12px">Upcoming beer, RTD, spirits, wine and food festivals in Maryland, DC and Delaware that could be worth a sponsorship,
        and local events (town festivals, concerts, music, film, art, cultural and gaming festivals) that are asking for sponsors, vendors or beverage donations.
        Found in the news and festival calendars once a day${checked ? `, last on ${esc(checked)}` : ''}.</p>
      <div class="wxd-legend" role="group" aria-label="Show">${[['all', `Everything (${all.length})`], ['drinks', `Drink & food festivals (${all.length - locals})`],
        ['local', `Local events (${locals})`]].map(([k, n]) => `<button type="button" class="chip${evGroup === k ? ' on' : ''}" data-ev-group="${k}">${n}</button>`).join('')}
        <button type="button" class="chip${evAsk ? ' on' : ''}" data-ev-ask aria-pressed="${evAsk}">Asking for sponsors</button></div>
      <div class="wxd-legend" role="group" aria-label="Kind">
        <button type="button" class="chip${evKind === 'all' ? ' on' : ''}" data-ev-kind="all">All kinds</button>
        ${kinds.map((k) => `<button type="button" class="chip${evKind === k ? ' on' : ''}" data-ev-kind="${k}">${KIND_NAMES[k]}</button>`).join('')}</div>
      ${states.length > 1 ? `<div class="wxd-legend" role="group" aria-label="Where">
        <button type="button" class="chip${evState === 'all' ? ' on' : ''}" data-ev-state="all">MD, DC & DE</button>
        ${states.map((k) => `<button type="button" class="chip${evState === k ? ' on' : ''}" data-ev-state="${k}">${STATE_NAMES[k]}</button>`).join('')}</div>` : ''}
      ${tracked.length ? `<section class="tdash-box"><h2 class="sc label">You're Tracking</h2>${tracked.map((f) =>
        `<div class="cal-row"><span class="cd">${esc(fmt(isoDay(f.start_date)))}</span><span class="cl"><b>${esc(f.name)}</b> · ${esc((STATUS.find(([k]) => k === f.status) || STATUS[0])[1])}</span></div>`).join('')}</section>` : ''}
      ${[...byMonth].map(([m, list]) => `<section class="tdash-box"><h2 class="sc label">${esc(m)}</h2>${list.map(evCard).join('')}</section>`).join('')
        || `<p class="muted" style="margin-top:16px">${all.length ? 'Nothing matches these filters.' : 'Nothing found yet. The search runs once a day; check back tomorrow.'}</p>`}
      ${passes ? `<p><button type="button" class="btn small" data-ev-pass>${evPass ? 'Hide' : 'Show'} the ${passes} marked “Not for us”</button></p>` : ''}
      <p class="wxd-note">Dates and details come from the listings and news stories they were found in, read by the AI, so confirm them with the organizer.
        Festivals usually sell sponsorships three to six months ahead. Mark one “Not for us” to tuck it away.</p>`;
  }

  async function showEvents(view) {
    view.innerHTML = `${sub('events')}<div class="skeleton"><div style="height:200px"></div></div>`;
    try {
      evData = await (await fetch('/api/trade/events', { cache: 'no-store' })).json();
      localStorage.setItem('bd-trade-events', JSON.stringify(evData));
    } catch {
      try { evData = JSON.parse(localStorage.getItem('bd-trade-events')); } catch { evData = null; }
    }
    if (!evData) { view.innerHTML = `${sub('events')}<p class="muted">Couldn’t load the festivals. Pull down to try again.</p>`; return; }
    drawEvents(view);
  }
  function saveFest(id, patch, msg) {
    const f = (evData.festivals || []).find((x) => x.id === id);
    return A().post('/api/trade/events', { id, ...patch }).then(() => {
      if (f) Object.assign(f, patch);
      localStorage.setItem('bd-trade-events', JSON.stringify(evData));
      A().toast(msg);
      drawEvents(viewEl);
      const open = viewEl.querySelector(`[data-fest="${CSS.escape(id)}"] .fest-track`);
      if (open && patch.status !== 'pass') open.open = true;
    }).catch(() => A().toast('Couldn’t save. Try again when online.'));
  }

  // ======================================================================== page and taps
  let viewEl = null;
  function show(view, page) {
    viewEl = view;
    if (page === 'opps') return showOpps(view);
    if (page === 'events') return showEvents(view);
    return showCalendar(view);
  }

  document.addEventListener('click', (e) => {
    if (!viewEl) return;
    const ek = e.target.closest('[data-ev-kind]');
    if (ek) { evKind = ek.dataset.evKind; drawEvents(viewEl); return; }
    const eg = e.target.closest('[data-ev-group]');
    if (eg) { evGroup = eg.dataset.evGroup; evKind = 'all'; drawEvents(viewEl); return; }
    if (e.target.closest('[data-ev-ask]')) { evAsk = !evAsk; drawEvents(viewEl); return; }
    const es = e.target.closest('[data-ev-state]');
    if (es) { evState = es.dataset.evState; drawEvents(viewEl); return; }
    if (e.target.closest('[data-ev-pass]')) { evPass = !evPass; drawEvents(viewEl); return; }
    const fs = e.target.closest('[data-fest-status]');
    if (fs) {
      const id = fs.closest('[data-fest-edit]').dataset.festEdit, status = fs.dataset.festStatus;
      saveFest(id, { status }, status === 'pass' ? 'Marked “Not for us”' : 'Status saved');
      return;
    }
    if (e.target.closest('[data-fest-share]')) {
      const f = (evData.festivals || []).find((x) => x.id === e.target.closest('[data-fest-edit]').dataset.festEdit);
      if (!f) return;
      const text = `${f.name}: ${evWhen(f)}${f.town ? `, ${f.town}, ${f.state}` : ''}. Sponsorship worth a look?`;
      if (navigator.share) navigator.share({ title: f.name, text, url: f.url }).catch(() => {});
      else navigator.clipboard.writeText(`${text} ${f.url}`).then(() => A().toast('Copied'));
      return;
    }
    const t = e.target.closest('[data-opp-type]');
    if (t) { oppType = t.dataset.oppType; drawOpps(viewEl); return; }
    const d = e.target.closest('[data-cal-days]');
    if (d) { calDays = Number(d.dataset.calDays); drawCalendar(viewEl); return; }
    const k = e.target.closest('[data-cal-kind]');
    if (k) { calKind = k.dataset.calKind; drawCalendar(viewEl); return; }
    const r = e.target.closest('[data-cal-reset]');
    if (r) {
      const cal = { ...(settings.calendar || {}) };
      const keep = cal[r.dataset.calReset] && cal[r.dataset.calReset].notes;
      cal[r.dataset.calReset] = keep ? { notes: keep } : undefined;
      saveSettings({ calendar: JSON.parse(JSON.stringify(cal)) }).then(() => { A().toast('Back to the standard dates'); drawCalendar(viewEl); })
        .catch(() => A().toast('Couldn’t save. Try again when online.'));
      return;
    }
    if (e.target.closest('[data-news-reset]')) {
      saveNews(Object.fromEntries((settings.coverage || []).map((c) => [c.key, c.default])), 'News weights back to the defaults');
      return;
    }
    if (e.target.closest('[data-opp-reset]')) {
      const w = Object.fromEntries(settings.factors.map((f) => [f.key, f.default]));
      saveSettings({ weights: w }).then(() => { A().toast('Weights back to the defaults'); drawOpps(viewEl); })
        .catch(() => A().toast('Couldn’t save. Try again when online.'));
    }
  });
  document.addEventListener('input', (e) => {
    const f = e.target.closest('[data-opp-weights], [data-news-weights]');
    if (!f) return;
    const total = [...f.querySelectorAll('input')].reduce((t, i) => t + (Number(i.value) || 0), 0);
    const el = f.querySelector('[data-opp-total]');
    if (el) el.textContent = String(total);
  });
  document.addEventListener('submit', (e) => {
    const nw = e.target.closest('[data-news-weights]');
    if (nw) {
      e.preventDefault();
      saveNews(Object.fromEntries([...nw.querySelectorAll('input')].map((i) => [i.name, Math.max(0, Math.min(100, Math.round(Number(i.value) || 0)))])), 'News weights saved');
      return;
    }
    const w = e.target.closest('[data-opp-weights]');
    if (w) {
      e.preventDefault();
      const weights = Object.fromEntries([...w.querySelectorAll('input')].map((i) => [i.name, Math.max(0, Math.min(100, Math.round(Number(i.value) || 0)))]));
      saveSettings({ weights }).then(() => { A().toast('Weights saved'); drawOpps(viewEl); }).catch(() => A().toast('Couldn’t save. Try again when online.'));
      return;
    }
    const fe = e.target.closest('[data-fest-edit]');
    if (fe) {
      e.preventDefault();
      saveFest(fe.dataset.festEdit, { notes: String(new FormData(fe).get('notes') || '').trim() }, 'Notes saved');
      return;
    }
    const c = e.target.closest('[data-cal-edit]');
    if (c) {
      e.preventDefault();
      const id = c.dataset.calEdit, item = ITEMS.find((x) => x.id === id);
      const fd = new FormData(c);
      const o = {};
      const y = new Date().getFullYear();
      const md = (v) => (v ? v.slice(5) : null);
      if (fd.get('start') && md(fd.get('start')) !== mmdd(item.start(y))) o.start = md(fd.get('start'));
      if (fd.get('end') && item.end && md(fd.get('end')) !== mmdd(item.end(y))) o.end = md(fd.get('end'));
      if (fd.get('end') && !item.end && item.kind === 'season') o.end = md(fd.get('end'));
      const lead = Number(fd.get('lead'));
      if (Number.isFinite(lead) && lead !== item.lead) o.lead = lead;
      const promo = Number(fd.get('promo'));
      if (fd.get('promo') !== null && Number.isFinite(promo) && promo !== item.promo) o.promo = promo;
      const notes = String(fd.get('notes') || '').trim();
      if (notes) o.notes = notes;
      const cal = { ...(settings.calendar || {}), [id]: o };
      saveSettings({ calendar: cal }).then(() => { A().toast('Saved'); drawCalendar(viewEl); }).catch(() => A().toast('Couldn’t save. Try again when online.'));
    }
  });

  window.BDTrade = { show, ITEMS, plan: (id, y) => plan(ITEMS.find((x) => x.id === id), y), setSettings: (s) => { settings = s; } };
})();

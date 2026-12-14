// Barnaba Daily front end. Plain JavaScript, no build step.
(() => {
  'use strict';

  // Filled in by the deploy workflow; "__APP_VERSION__" left as-is means a local test copy.
  const APP_VERSION = '__APP_VERSION__';
  const IS_DEV = APP_VERSION.indexOf('_') === 0;
  const TABS = ['front', 'sports', 'film', 'tech', 'markets', 'trade', 'world'];
  const TAB_NAMES = { front: 'Front Page', world: 'Nation & World', trade: 'The Trade', sports: 'Sports Desk', markets: 'Markets', tech: 'Tech', film: 'Film' };
  const view = document.getElementById('view');
  const tabsNav = document.getElementById('tabs');
  let current = null;
  let loading = false;

  // ---------- helpers ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '#');
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or private */ } },
  };

  function ago(ts) {
    if (!ts) return '';
    const m = Math.max(0, Math.round((Date.now() / 1000 - ts) / 60));
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.round(h / 24);
    return d === 1 ? 'yesterday' : `${d} days ago`;
  }

  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  document.getElementById('date').textContent = new Date().toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York',
  });

  // ---------- saved stories (kept on the phone too, for offline) ----------
  const stories = new Map(); // id -> story, for the buttons
  let saved = store.get('bd-saved', {});

  async function toggleSave(id) {
    const s = stories.get(id) || saved[id];
    if (!s) return;
    const wasSaved = !!saved[id];
    if (wasSaved) delete saved[id]; else saved[id] = { ...s, saved_at: Math.floor(Date.now() / 1000) };
    store.set('bd-saved', saved);
    document.querySelectorAll(`[data-save="${CSS.escape(id)}"]`).forEach((b) => b.setAttribute('aria-pressed', String(!wasSaved)));
    toast(wasSaved ? 'Removed from Saved' : 'Saved for later');
    if (!wasSaved) track('save', id);
    try {
      const res = wasSaved
        ? await fetch(`/api/saved/${encodeURIComponent(id)}`, { method: 'DELETE' })
        : await fetch('/api/saved', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(s) });
      if (!res.ok) throw new Error(res.status);
      if (wasSaved) dropReader(id); else prefetchReader(id);
    } catch {
      toast('Saved on this phone; will sync when back online');
      const q = store.get('bd-sync', []);
      q.push({ id, op: wasSaved ? 'del' : 'add' });
      store.set('bd-sync', q);
    }
  }

  async function flushSync() {
    const q = store.get('bd-sync', []);
    if (!q.length || !navigator.onLine) return;
    const left = [];
    for (const job of q) {
      try {
        const res = job.op === 'del'
          ? await fetch(`/api/saved/${encodeURIComponent(job.id)}`, { method: 'DELETE' })
          : saved[job.id] && await fetch('/api/saved', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(saved[job.id]) });
        if (res && !res.ok) throw new Error(res.status);
        if (job.op === 'add') prefetchReader(job.id); else dropReader(job.id);
      } catch { left.push(job); }
    }
    store.set('bd-sync', left);
  }

  async function share(id) {
    const s = stories.get(id) || saved[id];
    if (!s) return;
    if (navigator.share) {
      try { await navigator.share({ title: s.title, url: s.url }); track('share', id); } catch { /* cancelled */ }
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(s.url);
      toast('Link copied');
      track('share', id);
    }
  }

  // ---------- learning from taps ----------
  // Opens, saves and shares go to the newsroom so the feed can learn. Offline taps wait on the phone.
  function track(kind, id) {
    const s = stories.get(id) || saved[id] || {};
    const ev = { kind, id, source: s.source || null, tags: s.tags || null };
    const body = JSON.stringify(ev);
    if (navigator.onLine && navigator.sendBeacon && navigator.sendBeacon('/api/event', body)) return;
    const q = store.get('bd-events', []);
    q.push(ev);
    store.set('bd-events', q.slice(-200));
  }

  async function flushEvents() {
    const q = store.get('bd-events', []);
    if (!q.length || !navigator.onLine) return;
    store.set('bd-events', []);
    for (const ev of q) {
      try { await fetch('/api/event', { method: 'POST', body: JSON.stringify(ev) }); } catch { /* drop it */ }
    }
  }

  async function post(path, data) {
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    if (!res.ok) throw new Error(res.status);
    return res.json();
  }

  const TAG_LABELS = {
    ravens: 'the Ravens', orioles: 'the Orioles', usmnt: 'the USMNT', nfl: 'the NFL', mlb: 'MLB', nba: 'the NBA', nhl: 'the NHL',
    ai: 'AI', tv: 'TV', 'n/a beer': 'N/A beer', 'rtd & seltzer': 'RTDs & seltzer', 'm&a': 'mergers & deals',
    'fed & rates': 'the Fed & rates', 'etfs & investing': 'ETFs & investing', 'maryland & dc': 'Maryland & DC',
    'white house': 'the White House', congress: 'Congress', apple: 'Apple',
  };
  const tagLabel = (t) => TAG_LABELS[t] || t;
  const storyTags = (s) => (s.tags || '').split(',').filter((t) => t && t !== 'off-topic');

  // The ⋯ button: why this story is here, and ways to see less like it.
  function openSheet(id) {
    const s = stories.get(id) || saved[id];
    if (!s) return;
    closeSheet();
    const opts = [];
    if (s.source) opts.push(`<button class="sheet-btn" data-mute-kind="outlet" data-mute-key="${esc(s.source)}">Hide stories from ${esc(s.source)}</button>`);
    for (const t of storyTags(s)) {
      opts.push(`<button class="sheet-btn" data-mute-kind="tag" data-mute-key="${esc(t)}">Fewer stories about ${esc(tagLabel(t))}</button>`);
    }
    const el = document.createElement('div');
    el.className = 'sheet-wrap';
    el.innerHTML = `<div class="sheet" role="dialog" aria-label="Story options">
      <div class="sc">Why am I seeing this?</div>
      <p>${esc(reason(s))}</p>
      ${opts.join('')}
      <button class="sheet-btn cancel" data-sheet-close>Cancel</button>
    </div>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('open'));
  }

  function closeSheet() {
    document.querySelectorAll('.sheet-wrap').forEach((el) => el.remove());
  }

  async function mute(kind, key) {
    closeSheet();
    try {
      await post('/api/mute', { kind, key });
      toast(kind === 'outlet' ? `Hiding ${key}. Undo in Settings.` : `Fewer stories about ${tagLabel(key)}. Undo in Settings.`);
      if (kind === 'outlet') {
        document.querySelectorAll('article[data-source]').forEach((a) => { if (a.dataset.source === key) a.remove(); });
      }
      if (TABS.includes(current)) showFeed(current, { refresh: true, quiet: true });
    } catch {
      toast('Couldn’t reach the newsroom. Try again when online.');
    }
  }

  // ---------- offline copies of saved stories ----------
  // The service worker keeps each /api/reader/<id> answer, so saved stories open in airplane mode.
  async function prefetchReader(id) {
    try { await fetch(`/api/reader/${encodeURIComponent(id)}`); } catch { /* try again next time Saved opens */ }
  }

  async function dropReader(id) {
    if ('caches' in window) {
      try { (await caches.open('bd-reader')).delete(`/api/reader/${encodeURIComponent(id)}`); } catch { /* ignore */ }
    }
  }

  async function fillMissingReaders() {
    if (!('caches' in window) || !navigator.onLine) return;
    const cache = await caches.open('bd-reader');
    let n = 0;
    for (const id of Object.keys(saved)) {
      if (n >= 10) break;
      if (!(await cache.match(`/api/reader/${encodeURIComponent(id)}`))) { n++; await prefetchReader(id); }
    }
  }

  async function showReader(id) {
    const s = saved[id] || stories.get(id) || {};
    view.innerHTML = skeleton();
    let d = null;
    try {
      const res = await fetch(`/api/reader/${encodeURIComponent(id)}`);
      if (res.ok) d = await res.json();
    } catch { /* offline and not copied yet */ }
    if (current !== `read/${id}`) return;
    const st = { ...s, ...(d || {}) };
    if (!st.title) { view.innerHTML = '<div class="empty">That story isn’t in your Saved list.</div>'; return; }
    remember({ ...st, id });
    const r = (d && d.reader) || null;
    let body;
    if (r && r.status === 'ok') {
      body = r.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('');
    } else {
      const why = !d ? 'There’s no offline copy of this story yet. It’s made the next time you’re online.'
        : r && r.status === 'paywalled' ? 'This outlet is behind a paywall, so Barnaba Daily doesn’t keep a copy. Open it with your subscription.'
          : r && r.note === 'google' ? 'This story came through Google News, which doesn’t allow an offline copy.'
            : 'This site didn’t allow an offline copy.';
      body = `<p class="note">${esc(why)}</p>${st.summary ? `<p>${esc(st.summary)}</p>` : ''}`;
    }
    view.innerHTML = `<article class="reader">
      <a class="back" href="#saved">← Saved</a>
      ${st.source ? `<div class="sc label">${esc(st.source)}</div>` : ''}
      <h2 class="reader-title">${esc(st.title)}</h2>
      <div class="byline">${[st.published_at ? esc(ago(st.published_at)) : '', r && r.status === 'ok' ? '<span class="ok">Saved for offline reading</span>' : ''].filter(Boolean).join(' · ')}</div>
      ${st.image && navigator.onLine ? `<img class="photo" src="${esc(safeUrl(st.image))}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
      <div class="reader-body">${body}</div>
      <p class="reader-link"><a href="${esc(safeUrl(st.url))}" target="_blank" rel="noopener" data-open="${esc(id)}">Open the original story ↗</a></p>
    </article>` + colophon;
    window.scrollTo(0, 0);
  }

  // ---------- rendering ----------
  const ICON_SAVE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"/></svg>';
  const ICON_SHARE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4M5 12v8h14v-8"/></svg>';
  const ICON_MORE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>';

  function remember(s) { if (s) stories.set(s.id, s); return s; }

  function reason(s) {
    if (s.why) return s.why;
    if (s.reason) return s.reason;
    if (s.is_top) return 'A top story today.';
    return s.source ? `Latest from ${s.source}.` : '';
  }

  function actions(s) {
    return `<div class="actions">
      <button class="icon-btn small" data-save="${esc(s.id)}" aria-pressed="${!!saved[s.id]}" aria-label="Save for later">${ICON_SAVE}</button>
      <button class="icon-btn small" data-share="${esc(s.id)}" aria-label="Share">${ICON_SHARE}</button>
      <button class="icon-btn small more-btn" data-more="${esc(s.id)}" aria-label="Why am I seeing this? and options">${ICON_MORE}</button>
    </div>`;
  }

  function byline(s) {
    return `<span class="byline">${s.priority ? '<span class="pri">Priority</span> ' : ''}${s.source ? `<b>${esc(s.source)}</b> · ` : ''}${esc(ago(s.published_at))}</span>`;
  }

  function link(s, inner) {
    return `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener" data-open="${esc(s.id)}">${inner}</a>`;
  }

  function leadHtml(s, label) {
    if (!remember(s)) return '';
    return `<article class="lead d-${esc(s.tab)}" data-source="${esc(s.source || '')}">
      ${label ? `<div class="sc label">${esc(label)}</div>` : ''}
      ${s.image ? link(s, `<img class="photo" src="${esc(safeUrl(s.image))}" alt="" loading="eager" referrerpolicy="no-referrer" onerror="this.remove()">`) : ''}
      <h2>${link(s, esc(s.title))}</h2>
      ${s.summary ? `<p>${esc(s.summary)}</p>` : ''}
      <div class="meta">${byline(s)}${actions(s)}</div>
      <div class="why">Why am I seeing this? ${esc(reason(s))}</div>
    </article>`;
  }

  function gridHtml(list, showLabel) {
    if (!list || !list.length) return '';
    return `<section class="grid" aria-label="More top stories">${list.map((s) => {
      remember(s);
      return `<article class="d-${esc(s.tab)}" data-source="${esc(s.source || '')}">
        ${showLabel ? `<div class="sc label">${esc(TAB_NAMES[s.tab] || '')}</div>` : ''}
        <h3>${link(s, esc(s.title))}</h3>
        <div class="meta">${byline(s)}${actions(s)}</div>
        <div class="why">${esc(reason(s))}</div>
      </article>`;
    }).join('')}</section>`;
  }

  function itemHtml(s, withSummary) {
    remember(s);
    return `<article class="item" data-source="${esc(s.source || '')}">
      <h3>${link(s, esc(s.title))}</h3>
      ${withSummary && s.summary ? `<p>${esc(s.summary)}</p>` : ''}
      <div class="meta">${byline(s)}${actions(s)}</div>
    </article>`;
  }

  function savedItemHtml(s) {
    remember(s);
    return `<article class="item" data-source="${esc(s.source || '')}">
      <h3><a href="#read/${esc(encodeURIComponent(s.id))}">${esc(s.title)}</a></h3>
      ${s.summary ? `<p>${esc(s.summary)}</p>` : ''}
      <div class="meta">${byline(s)}${actions(s)}</div>
    </article>`;
  }

  function boxHtml(box, withLinks) {
    if (!box || !box.stories || (!box.stories.length && !(withLinks && box.links))) return '';
    const links = withLinks && box.links
      ? `<div class="box-links"><span class="sc">Go to</span> ${box.links.map(([n, u]) =>
          `<a href="${esc(safeUrl(u))}" target="_blank" rel="noopener">${esc(n)}</a>`).join('')}</div>` : '';
    return `<div class="openings"><div class="sc">${esc(box.title)}</div>${box.stories.map((s) => itemHtml(s)).join('')
      || '<p class="why">Nothing new in the past month.</p>'}${links}</div>`;
  }

  function stamp(ts) {
    return ts ? `<div class="stamp">Newest story ${esc(ago(ts))}</div>` : '';
  }

  const colophon = '<div class="colophon"><div class="pf">Barnaba Daily</div><div>Pull down to refresh · swipe for sections</div></div>';

  // ---------- the morning briefing ----------
  function sourcesHtml(links) {
    return (links || []).map((l) => `<a href="${esc(safeUrl(l.url))}" target="_blank" rel="noopener" title="${esc(l.title)}">${esc(l.source || 'Source')}</a>`).join(' · ');
  }

  function freshBriefing(b) {
    return b && b.generated_at && Date.now() / 1000 - b.generated_at < 20 * 3600;
  }

  function briefingBoxHtml(b) {
    if (!freshBriefing(b) || !(b.top || []).length) return '';
    return `<section class="brief-box" aria-label="Morning briefing">
      <div class="brief-head"><h2 class="pf">The Morning Briefing</h2><span class="sc muted">Top line</span></div>
      <ol>${b.top.map((t) => `<li>${esc(t.text)} <span class="src">${sourcesHtml(t.links)}</span></li>`).join('')}</ol>
      <a class="brief-more" href="#briefing">Read the full briefing →</a>
    </section>`;
  }

  function renderBriefing(b) {
    if (!b) return '<h2 class="page-title">The Morning Briefing</h2><div class="empty">The first briefing arrives tomorrow at 6:00 AM.</div>';
    const items = (list) => list.map((t) => `<li>${esc(t.text)} <span class="src">${sourcesHtml(t.links)}</span></li>`).join('');
    return `<h2 class="page-title">The Morning Briefing</h2>
      <div class="brief-dateline"><span>${esc(b.dateline || '')}</span><span class="edition">${esc(b.edition || '')}</span></div>
      ${b.weather ? `<p class="brief-wx"><span class="sc">Weather</span> ${esc(b.weather)}</p>` : ''}
      ${b.fallback ? '<p class="note">The AI summary wasn’t available this morning, so here are the top headlines.</p>' : ''}
      ${(b.top || []).length ? `<section class="brief-sec"><h3 class="sc label">Top line</h3><ol class="brief-top">${items(b.top)}</ol></section>` : ''}
      ${(b.sections || []).filter((sec) => sec.items.length).map((sec) => `<section class="brief-sec d-${esc(sec.key)}">
        <h3 class="sc label">${esc(sec.title)} <a class="more" href="#${esc(sec.key)}">More →</a></h3>
        <ul>${items(sec.items)}</ul></section>`).join('')}
      <div class="stamp">Every item links to the stories it's based on.</div>` + colophon;
  }

  async function showBriefing() {
    const cached = store.get('bd-briefing', null);
    view.innerHTML = cached ? renderBriefing(cached) : skeleton();
    const b = await loadBriefing(true);
    if (current === 'briefing') view.innerHTML = renderBriefing(b || cached);
  }

  async function loadBriefing(fresh) {
    try {
      const res = await fetch('/api/briefing', { cache: fresh ? 'no-cache' : 'default' });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(res.status);
      const b = await res.json();
      store.set('bd-briefing', b);
      return b;
    } catch {
      return store.get('bd-briefing', null);
    }
  }

  function renderFront(d) {
    if (!d.lead && !(d.secondary || []).length) return emptyHtml();
    let html = briefingBoxHtml(store.get('bd-briefing', null)) + leadHtml(d.lead, d.lead ? TAB_NAMES[d.lead.tab] : '') + gridHtml(d.secondary, true);
    for (const sec of d.sections || []) {
      const boxes = sec.boxes || [];
      if (!sec.stories.length && !boxes.some((b) => b.stories.length)) continue;
      html += `<section class="section d-${esc(sec.tab)}" aria-label="${esc(sec.title)}">
        <h2 class="sc label">${esc(sec.title)}${TABS.includes(sec.tab) ? ` <a class="more" href="#${esc(sec.tab)}">More →</a>` : ''}</h2>
        ${sec.stories.map((s) => itemHtml(s)).join('')}
        ${boxes.map((b) => boxHtml(b)).join('')}
      </section>`;
    }
    return html + stamp(d.updated) + colophon;
  }

  const QUICK_LINKS = {
    sports: [['FanGraphs', 'https://www.fangraphs.com/'], ['PFF', 'https://www.pff.com/'], ['Subvertadown', 'https://subvertadown.com/']],
    world: [['AP News', 'https://apnews.com/']],
    tech: [['Techmeme', 'https://www.techmeme.com/'], ['HF Papers', 'https://huggingface.co/papers']],
    film: [['Box Office Mojo', 'https://www.boxofficemojo.com/'], ['JustWatch', 'https://www.justwatch.com/us/movies/new'],
      ['Reelgood', 'https://reelgood.com/'], ['Letterboxd', 'https://letterboxd.com/journal/']],
  };

  function quickLinks(tab) {
    const links = QUICK_LINKS[tab];
    if (!links) return '';
    return `<nav class="quick" aria-label="Priority sites"><span class="sc">Your sites</span>${links.map(([n, u]) =>
      `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)} →</a>`).join('')}</nav>`;
  }

  function renderTab(tab, d) {
    const boxes = d.boxes || [];
    if (!d.lead && !(d.stories || []).length && !boxes.some((b) => b.stories.length)) return quickLinks(tab) + emptyHtml();
    let html = quickLinks(tab) + leadHtml(d.lead, TAB_NAMES[tab]) + gridHtml(d.secondary, false);
    for (const b of boxes) {
      const box = boxHtml(b, true);
      if (box) html += `<section class="section" aria-label="${esc(b.title)}">${box}</section>`;
    }
    if ((d.stories || []).length) {
      html += `<section class="section" aria-label="More stories"><h2 class="sc label">More from ${esc(TAB_NAMES[tab])}</h2>
        ${d.stories.map((s) => itemHtml(s, true)).join('')}</section>`;
    }
    return html + stamp(d.updated) + colophon;
  }

  function emptyHtml() {
    return '<div class="empty">No stories yet. The news robot collects stories every 30 minutes; check back soon.</div>';
  }

  function skeleton() {
    return `<div class="skeleton" aria-hidden="true"><div style="height:14px;width:30%"></div><div style="aspect-ratio:3/2"></div>
      <div style="height:28px"></div><div style="height:28px;width:80%"></div><div style="height:60px"></div></div>`;
  }

  // ---------- views ----------
  async function showFeed(tab, { refresh = false, quiet = false } = {}) {
    const cached = store.get(`bd-feed-${tab}`, null);
    if (cached && !refresh) paint(tab, cached);
    else if (!cached && !quiet) view.innerHTML = skeleton();
    loading = true;
    const liveP = STRIP_TABS.includes(tab) ? loadLive(refresh) : null;
    try {
      const res = await fetch(`/api/feed?tab=${tab}`, { cache: refresh ? 'no-cache' : 'default' });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      store.set(`bd-feed-${tab}`, data);
      if (tab === 'front') await loadBriefing(refresh);
      if (liveP) await liveP;
      if (current === tab) {
        const y = window.scrollY;
        paint(tab, data);
        if (quiet) window.scrollTo(0, y);
      }
    } catch {
      if (current === tab) {
        if (cached) { paint(tab, cached); toast('Offline: showing the last stories loaded'); }
        else view.innerHTML = '<div class="empty">Can\'t reach the newsroom right now. Pull down to try again.</div>';
      }
    } finally { loading = false; }
  }

  // Masthead: when the headlines were last brought up to date.
  function setEdition(data) {
    const ts = data && (data.fetched || data.updated);
    if (!ts) return;
    const t = new Date(ts * 1000);
    const today = t.toDateString() === new Date().toDateString();
    const time = t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    document.getElementById('edition').textContent =
      `Updated ${today ? '' : t.toLocaleDateString('en-US', { weekday: 'short' }) + ' '}${time}`;
  }

  function paint(tab, data) {
    setEdition(data);
    view.className = tab === 'front' ? '' : `d-${tab}`; // each desk has its own color
    const live = store.get('bd-live', null);
    view.innerHTML = (tab === 'front' ? weatherHtml(live && live.weather) : '') + stripHtml(tab, live) +
      (tab === 'front' ? renderFront(data) : renderTab(tab, data));
  }

  // ---------- weather ----------
  // The kind of weather, for colors: sun, moon, partly, cloud, fog, rain, snow, storm.
  function wxKind(code, day = true) {
    if (code === 0 || code === 1) return day ? 'sun' : 'moon';
    if (code === 2) return day ? 'partly' : 'cloud';
    if (code === 3) return 'cloud';
    if (code === 45 || code === 48) return 'fog';
    if (code >= 71 && code <= 77 || code === 85 || code === 86) return 'snow';
    if (code >= 95) return 'storm';
    if (code >= 51) return 'rain';
    return 'cloud';
  }

  const WX_CHAR = { sun: '☀', moon: '☾', partly: '⛅', cloud: '☁', fog: '☁', rain: '☂', snow: '❄', storm: '⚡' };
  function wxGlyph(code, day = true) {
    const k = wxKind(code, day);
    return `<span class="g g-${k}">${WX_CHAR[k]}\uFE0E</span>`; // plain symbols (not emoji), colored by CSS
  }

  // Temperature → color band, from freezing blue to hot red.
  function tempClass(t) {
    if (t === null || t === undefined) return '';
    return t <= 32 ? 't-freeze' : t < 50 ? 't-cold' : t < 70 ? 't-mild' : t < 85 ? 't-warm' : 't-hot';
  }
  const temp = (t) => `<span class="${tempClass(t)}">${esc(t)}°</span>`;

  function hourLabel(iso) {
    const h = Number(String(iso).slice(11, 13));
    return h === 0 ? '12 AM' : h === 12 ? 'Noon' : h < 12 ? `${h} AM` : `${h - 12} PM`;
  }

  function dayLabel(date) {
    return new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' });
  }

  function weatherHtml(w) {
    if (!w || !w.current || w.current.temp === null) return '';
    const c = w.current;
    const today = (w.days || [])[0] || {};
    const alerts = (w.alerts || []).map((a) => `<div class="wx-alert">⚠\uFE0E ${esc(a.event)}${a.ends ? ` until ${esc(new Date(a.ends).toLocaleString('en-US',
      { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }))}` : ''}</div>`).join('');
    // Chance of rain: blue text with a small bar.
    const pop = (p) => (p ? `<div class="wx-s pop">${esc(p)}%<i style="width:${Math.min(100, Math.max(8, p))}%"></i></div>` : '<div class="wx-s">&nbsp;</div>');
    const cell = (label, glyph, main, p) => `<div class="wx-cell"><div class="wx-l">${esc(label)}</div><div class="wx-g">${glyph}</div>
      <div class="wx-m">${main}</div>${pop(p)}</div>`;
    const hours = (w.hours || []).map((h) => cell(hourLabel(h.time), wxGlyph(h.code, h.day), temp(h.temp), h.pop));
    const days = (w.days || []).slice(1, 4).map((d) => cell(dayLabel(d.date), wxGlyph(d.code), `${temp(d.hi)} <span class="lo">${temp(d.lo)}</span>`, d.pop));
    return `<section class="weather wx-${wxKind(c.code, c.day)}" aria-label="Weather">
      <div class="wx-head"><span class="sc">Weather · ${esc(w.place || '')}</span><a class="more" href="#settings">Change</a></div>
      <div class="wx-now">
        <div class="wx-temp">${wxGlyph(c.code, c.day)}<span class="${tempClass(c.temp)}">${esc(c.temp)}°</span></div>
        <div class="wx-desc"><b>${esc(c.text)}</b>, feels like ${temp(c.feels)}<br>
          High ${temp(today.hi)} · Low ${temp(today.lo)}${today.pop ? ` · <span class="pop-t">${esc(today.pop)}% chance of rain</span>` : ''}${c.wind ? ` · Wind ${esc(c.wind)} mph` : ''}</div>
      </div>
      ${alerts}
      ${hours.length ? `<div class="wx-grid">${hours.join('')}</div>` : ''}
      ${days.length ? `<div class="wx-grid wx-days">${days.join('')}</div>` : ''}
    </section>`;
  }

  // ---------- live strip: scores, lines, index levels, prices ----------
  const STRIP_TABS = ['front', 'sports', 'markets'];

  async function loadLive(fresh) {
    try {
      const res = await fetch('/api/live', { cache: fresh ? 'no-cache' : 'default' });
      if (!res.ok) throw new Error(res.status);
      store.set('bd-live', await res.json());
    } catch { /* keep the last copy */ }
  }

  function fmtLine(g, s) {
    if (s === null || s === undefined) return '';
    if (s === 0) return 'PK';
    return s < 0 ? `${g.home.abbr} ${s}` : `${g.away.abbr} -${s}`;
  }

  function gameCell(g) {
    const pre = g.state === 'pre';
    const tc = (t) => (/^#[0-9a-f]{6}$/i.test(t.color || '') ? ` style="--tc:${t.color}"` : '');
    const row = (t) => `<div class="g-row"><span class="tm"${tc(t)}>${esc(t.abbr)}</span>${pre ? '' : `<b>${esc(t.score ?? '')}</b>`}</div>`;
    const moved = g.openSpread !== null && g.openSpread !== undefined && g.spread !== g.openSpread;
    const line = [fmtLine(g, g.spread), g.total ? `O/U ${g.total}` : ''].filter(Boolean).join(' · ');
    return `<div class="cell${g.team ? ' mine' : ''}${g.state === 'in' ? ' live' : ''}">
      <div class="c-top">${esc(g.league.toUpperCase())} · ${esc(pre ? new Date(g.start * 1000).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : g.detail)}</div>
      ${row(g.away)}${row(g.home)}
      ${pre && line ? `<div class="c-line">${esc(line)}${moved ? `<span class="op"> (op. ${esc(fmtLine(g, g.openSpread))})</span>` : ''}</div>` : ''}
    </div>`;
  }

  // A small chart of the day's 15-minute prices, with yesterday's close as a dotted line.
  function sparkSvg(q, up) {
    const pts = q.spark;
    if (!pts || pts.length < 3) return '';
    const W = 84, H = 24;
    const all = q.prev ? [...pts, q.prev] : pts;
    const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
    const y = (v) => (H - 2 - ((v - lo) / span) * (H - 4)).toFixed(1);
    const line = pts.map((v, i) => `${((i / (pts.length - 1)) * W).toFixed(1)},${y(v)}`).join(' ');
    const base = q.prev ? `<line x1="0" x2="${W}" y1="${y(q.prev)}" y2="${y(q.prev)}" class="sp-prev"/>` : '';
    return `<svg class="spark ${up ? 'up' : 'down'}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">
      ${base}<polygon points="0,${H} ${line} ${W},${H}" class="sp-fill"/><polyline points="${line}" class="sp-line"/></svg>`;
  }

  function quoteCell(q) {
    const up = (q.change || 0) >= 0;
    const price = q.price >= 1000 ? q.price.toLocaleString('en-US', { maximumFractionDigits: 0 }) : q.price.toFixed(2);
    const has = q.change !== null && q.change !== undefined && q.pct !== null;
    return `<div class="cell q ${has ? (up ? 'up' : 'down') : ''}">
      <div class="c-top">${esc(q.name)}</div>
      <div class="q-price">${esc(price)}</div>
      ${has ? `<div class="q-chg ${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${esc(Math.abs(q.pct).toFixed(2))}%</div>` : ''}
      ${sparkSvg(q, up)}
    </div>`;
  }

  function stripHtml(tab, live) {
    if (!live || !STRIP_TABS.includes(tab)) return '';
    const mk = live.markets || {};
    const t = Date.now() / 1000;
    let cells = [];
    let label = '';
    if (tab === 'sports') {
      label = 'Scores & lines';
      cells = (live.games || []).map(gameCell);
    } else if (tab === 'markets') {
      label = 'Markets';
      cells = [...(mk.indexes || []), ...(mk.futures || []), ...(mk.holdings || [])].map(quoteCell);
    } else {
      label = 'Live';
      // Front Page: your teams' games around today, any NFL game being played, then the main indexes and your holdings.
      const games = (live.games || []).filter((g) => (g.team && Math.abs(g.start - t) < 2 * 86400) || (g.league === 'nfl' && g.state === 'in'));
      cells = [...games.map(gameCell), ...(mk.indexes || []).slice(0, 4).map(quoteCell), ...(mk.holdings || []).map(quoteCell)];
    }
    let moves = '';
    if (tab === 'sports' && (live.moves || []).length) {
      moves = `<div class="openings moves"><div class="sc">Line moves</div>${live.moves.slice(0, 5).map((m) =>
        `<div class="move"><b>${esc(m.title.replace(/^Line move · /, ''))}</b> ${esc(m.body)} <span class="muted">${esc(ago(m.at))}</span></div>`).join('')}</div>`;
    }
    if (!cells.length) return moves;
    return `<section class="strip-wrap" aria-label="${esc(label)}">
      <div class="strip-head"><span class="sc">${esc(label)}</span><span class="muted">${live.updated ? `updated ${esc(ago(live.updated))}` : ''}</span></div>
      <div class="strip">${cells.join('')}</div></section>${moves}`;
  }

  async function showSaved() {
    const paintSaved = () => {
      const list = Object.values(saved).sort((a, b) => (b.saved_at || 0) - (a.saved_at || 0));
      view.innerHTML = `<h2 class="page-title">Saved</h2>` + (list.length
        ? `<p class="note">Tap a headline to read it here, even offline.</p><section class="section" aria-label="Saved stories">${list.map((s) => savedItemHtml(s)).join('')}</section>`
        : '<div class="empty">Nothing saved yet. Tap the bookmark on any story to keep it here.</div>');
    };
    paintSaved();
    try {
      await flushSync();
      const res = await fetch('/api/saved', { cache: 'no-cache' });
      if (!res.ok) return;
      const { stories: list } = await res.json();
      const next = {};
      for (const s of list) next[s.id] = { ...saved[s.id], ...s };
      // keep anything saved offline that hasn't synced yet
      for (const job of store.get('bd-sync', [])) if (job.op === 'add' && saved[job.id]) next[job.id] = saved[job.id];
      saved = next;
      store.set('bd-saved', saved);
      if (current === 'saved') paintSaved();
      fillMissingReaders();
    } catch { /* offline: local copy is fine */ }
  }

  function showSettings() {
    const theme = store.get('bd-theme-v', 'system');
    const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    view.innerHTML = `<h2 class="page-title">Settings</h2>
      <div class="setting"><h3 class="sc">Appearance</h3>
        <div class="seg" role="group" aria-label="Appearance">
          ${['system', 'light', 'dark'].map((t) => `<button data-theme-opt="${t}" aria-pressed="${t === theme}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}
        </div></div>
      <div id="wx-box" class="setting"><h3 class="sc">Weather location</h3><p class="muted">Loading…</p></div>
      <div id="alert-box" class="setting"><h3 class="sc">Line-move alerts</h3><p class="muted">Loading…</p></div>
      ${standalone ? '' : `<div class="setting"><h3 class="sc">Add to Home Screen</h3>
        <p>In Safari, tap the Share button, then “Add to Home Screen”. Barnaba Daily then opens full screen like an app.</p></div>`}
      <div class="setting"><h3 class="sc">Refresh stored copies</h3>
        <p style="margin-bottom:10px">Clears the stories kept on this phone (your Saved list stays).</p>
        <button class="btn" data-clear>Clear stored stories</button></div>
      <div class="setting"><h3 class="sc">App version</h3>
        <p style="margin-bottom:10px">This phone has version <b>${esc(IS_DEV ? 'test copy' : APP_VERSION)}</b>. If a tab or a new feature isn't showing up, this reloads the newest version of the app.</p>
        <button class="btn" data-update>Get the latest version</button></div>
      <div id="learn-box" class="setting"><h3 class="sc">What the app has learned</h3><p class="muted">Loading…</p></div>
      <div id="mute-box" class="setting"><h3 class="sc">Hidden &amp; fewer</h3><p class="muted">Loading…</p></div>
      <div id="watch-box" class="setting"><h3 class="sc">Watchlists</h3><p class="muted">Loading…</p></div>

      <div class="colophon"><div class="pf">Barnaba Daily</div></div>`;
    loadLearning();
    loadWatchlists();
    loadAlerts();
    loadWeatherPlace();
  }

  async function loadWeatherPlace(results) {
    const box = document.getElementById('wx-box');
    if (!box) return;
    let place = null;
    try { ({ place } = await (await fetch('/api/weather/place', { cache: 'no-store' })).json()); } catch { /* offline */ }
    if (!document.body.contains(box)) return;
    box.innerHTML = `<h3 class="sc">Weather location</h3>
      <p>The Front Page shows the weather for <b>${esc(place ? place.name : '…')}</b>.</p>
      ${'geolocation' in navigator ? '<button class="btn" data-wx-locate style="margin:8px 0 4px">Use my current location</button>' : ''}
      <form class="add-row" data-wx-search>
        <input type="text" name="q" maxlength="80" placeholder="Search a town or ZIP code" aria-label="Search for a weather location" autocomplete="off">
        <button class="btn" type="submit">Search</button>
      </form>
      ${results ? (results.length ? `<div class="wx-results">${results.map((r, i) =>
        `<button class="sheet-btn" data-wx-pick="${i}">${esc(r.name)}<span class="muted"> · ${esc(r.detail)}</span></button>`).join('')}</div>`
        : '<p class="muted" style="margin-top:8px">No places found. Try a ZIP code or “City, State”.</p>') : ''}`;
    loadWeatherPlace.results = results || [];
  }

  async function searchWeather(q) {
    try {
      const { places } = await (await fetch(`/api/weather/places?q=${encodeURIComponent(q)}`)).json();
      loadWeatherPlace(places);
    } catch { toast('Couldn’t search right now. Try again when online.'); }
  }

  function locateWeather() {
    toast('Finding your location…');
    navigator.geolocation.getCurrentPosition(async (pos) => {
      try {
        const r = await post('/api/weather/locate', { lat: pos.coords.latitude, lon: pos.coords.longitude });
        savePickedWeather(r);
      } catch { toast('Couldn’t save that. Try again when online.'); }
    }, (err) => {
      toast(err.code === 1 ? 'Location is off for Barnaba Daily. You can search a town instead.' : 'Couldn’t find your location. Try again.');
    }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 10 * 60 * 1000 });
  }

  function savePickedWeather(r) {
    const live = store.get('bd-live', null) || {};
    live.weather = r.weather;
    store.set('bd-live', live);
    toast(`Weather now shows ${r.place.name}`);
    loadWeatherPlace();
  }

  async function pickWeather(i) {
    const p = (loadWeatherPlace.results || [])[i];
    if (!p) return;
    try {
      savePickedWeather(await post('/api/weather/place', p));
    } catch { toast('Couldn’t save that. Try again when online.'); }
  }

  // ---------- line-move alerts (web push) ----------
  async function pushState() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return { supported: false };
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return { supported: true, reg, sub };
  }

  async function loadAlerts() {
    const box = document.getElementById('alert-box');
    let d;
    try {
      const res = await fetch('/api/alerts/settings', { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
      d = await res.json();
    } catch {
      box?.insertAdjacentHTML('beforeend', offline);
      return;
    }
    const st = await pushState().catch(() => ({ supported: false }));
    if (!box || !document.body.contains(box)) return;
    const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    const s = d.settings;
    const opt = (vals, cur) => vals.map((v) => `<option value="${v}"${Number(cur) === v ? ' selected' : ''}>${v} points</option>`).join('');
    let onOff;
    if (!st.supported) {
      onOff = standalone ? '<p>This phone can’t receive web alerts. iPhones need iOS 16.4 or later.</p>'
        : '<p>To get alerts, open Barnaba Daily from its Home Screen icon (Safari’s Share button → “Add to Home Screen”), then come back here.</p>';
    } else if (st.sub && Notification.permission === 'granted') {
      onOff = `<p>Alerts are <b>on</b> for this phone.</p>
        <div class="btn-row"><button class="btn" data-push-test>Send a test alert</button><button class="btn" data-push-off>Turn off</button></div>`;
    } else if (Notification.permission === 'denied') {
      onOff = '<p>Alerts are blocked for Barnaba Daily. Turn them on in the iPhone Settings app → Notifications → Barnaba Daily.</p>';
    } else {
      onOff = '<p>Get a notification when a betting line moves a lot before kickoff.</p><button class="btn" data-push-on>Turn on alerts</button>';
    }
    box.innerHTML = `<h3 class="sc">Line-move alerts</h3>
      ${onOff}
      <p style="margin-top:10px">Lines are checked every 15 minutes on game days and double-checked with other sportsbooks before an alert goes out.</p>
      <label class="field"><span>Alert when the spread moves</span><select data-alert="spread">${opt([1, 1.5, 2, 2.5, 3], s.spread)}</select></label>
      <label class="field"><span>Alert when the total moves</span><select data-alert="total">${opt([1, 1.5, 2, 2.5, 3, 4], s.total)}</select></label>
      <label class="field"><span>NFL spread crosses 3 or 7</span><input type="checkbox" data-alert="keys"${s.keys ? ' checked' : ''}></label>
      <label class="field"><span>NFL games</span><select data-alert="nfl">
        ${[['all', 'Every game'], ['teams', 'Just my teams'], ['off', 'None']].map(([v, n]) => `<option value="${v}"${s.nfl === v ? ' selected' : ''}>${n}</option>`).join('')}
      </select></label>
      <label class="field"><span>My MLB teams’ games</span><input type="checkbox" data-alert="mlb"${s.mlb ? ' checked' : ''}></label>`;
  }

  async function pushOn() {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { toast('Alerts not allowed'); loadAlerts(); return; }
      const { key } = await (await fetch('/api/push/key')).json();
      if (!key) { toast('Alerts aren’t set up at the newsroom yet'); return; }
      const st = await pushState();
      const sub = st.sub || await st.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlKey(key) });
      await post('/api/push/subscribe', sub.toJSON());
      toast('Alerts are on');
    } catch (e) {
      toast('Couldn’t turn on alerts. Try again.');
    }
    loadAlerts();
  }

  async function pushOff() {
    try {
      const st = await pushState();
      if (st.sub) {
        await post('/api/push/unsubscribe', { endpoint: st.sub.endpoint }).catch(() => {});
        await st.sub.unsubscribe();
      }
      toast('Alerts are off for this phone');
    } catch { toast('Couldn’t turn off alerts. Try again.'); }
    loadAlerts();
  }

  async function pushTest() {
    try {
      const st = await pushState();
      if (!st.sub) return;
      // Re-send the subscription first, in case the newsroom forgot this phone.
      await post('/api/push/subscribe', st.sub.toJSON());
      const r = await post('/api/push/test', { endpoint: st.sub.endpoint });
      toast(r.ok ? 'Test alert sent' : 'The test alert didn’t go through');
    } catch { toast('The test alert didn’t go through'); }
  }

  function urlKey(b64) {
    const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  }

  async function saveAlertSetting(el) {
    const k = el.dataset.alert;
    const v = el.type === 'checkbox' ? el.checked : (k === 'nfl' ? el.value : Number(el.value));
    try { await post('/api/alerts/settings', { [k]: v }); toast('Saved'); } catch { toast('Couldn’t save. Try again when online.'); }
  }

  const offline = '<p class="muted">Can’t reach the newsroom right now. Try again when online.</p>';

  async function loadLearning() {
    let d;
    try {
      const res = await fetch('/api/learning', { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
      d = await res.json();
    } catch {
      document.getElementById('learn-box')?.insertAdjacentHTML('beforeend', offline);
      return;
    }
    const learn = document.getElementById('learn-box');
    const mutes = document.getElementById('mute-box');
    if (!learn || !mutes) return;
    const chips = (list) => list.map((x) => `<span class="chip">${esc(x.label)}</span>`).join('');
    learn.innerHTML = `<h3 class="sc">What the app has learned</h3>
      <p>Stories you open count a little; saves and shares count more. Old taps fade over about a month.
      One story in ten is a top story, whatever you tap. You've tapped <b>${d.taps30}</b> ${d.taps30 === 1 ? 'story' : 'stories'} in the last 30 days.</p>
      ${d.topics.length ? `<div class="chip-label">Topics you read most</div><div class="chips">${chips(d.topics)}</div>` : ''}
      ${d.outlets.length ? `<div class="chip-label">Outlets you read most</div><div class="chips">${chips(d.outlets)}</div>` : ''}
      ${!d.topics.length && !d.outlets.length ? '<p class="muted" style="margin-top:8px">Nothing yet. Keep reading and the feed will start to follow your taps.</p>' : ''}
      <button class="btn" data-reset style="margin-top:10px">Start over (forget my taps)</button>`;
    mutes.innerHTML = `<h3 class="sc">Hidden &amp; fewer</h3>
      ${d.mutes.length ? `<p>Tap × to bring one back.</p><div class="chips">${d.mutes.map((m) =>
        `<span class="chip">${m.kind === 'outlet' ? 'Hidden: ' : 'Fewer: '}${esc(m.label)}
          <button class="chip-x" data-unmute-kind="${esc(m.kind)}" data-unmute-key="${esc(m.key)}" aria-label="Bring back ${esc(m.label)}">×</button></span>`).join('')}</div>`
        : '<p class="muted">Nothing hidden. Use the ⋯ button on any story to hide an outlet or see less of a topic.</p>'}`;
  }

  const WATCH_NAMES = [
    ['nfl', 'NFL teams', 'a team, e.g. Washington Commanders'], ['mlb', 'MLB teams', 'a team, e.g. Washington Nationals'],
    ['soccer', 'Soccer teams', 'a team, e.g. D.C. United'], ['holding', 'Holdings (tickers)', 'a ticker, e.g. SCHD'],
    ['us_index', 'US indexes', 'an index, e.g. Russell 2000'], ['intl_index', 'International indexes', 'an index, e.g. CAC 40'],
    ['supplier', 'Suppliers & brands', 'a brand or supplier'], ['distributor', 'Competing distributors', 'a distributor'],
  ];

  async function loadWatchlists() {
    const box = document.getElementById('watch-box');
    let lists;
    try {
      const res = await fetch('/api/watchlists', { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
      ({ lists } = await res.json());
    } catch {
      box?.insertAdjacentHTML('beforeend', offline);
      return;
    }
    if (!box || !document.body.contains(box)) return;
    box.innerHTML = `<h3 class="sc">Watchlists</h3>
      <p>The news robot searches for everything here. Changes show up within about half an hour.</p>
      ${WATCH_NAMES.map(([kind, name, hint]) => `<div class="watch">
        <div class="chip-label">${esc(name)}</div>
        <div class="chips">${(lists[kind] || []).map((v) => `<span class="chip">${esc(v)}
          <button class="chip-x" data-watch-del="${esc(kind)}" data-value="${esc(v)}" aria-label="Remove ${esc(v)}">×</button></span>`).join('')
          || '<span class="muted">None</span>'}</div>
        <form class="add-row" data-watch-add="${esc(kind)}">
          <input type="text" name="value" maxlength="60" placeholder="Add ${esc(hint)}" aria-label="Add to ${esc(name)}" autocomplete="off">
          <button class="btn" type="submit">Add</button>
        </form></div>`).join('')}`;
  }

  async function watchChange(method, kind, value) {
    try {
      const res = await fetch('/api/watchlists', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, value }) });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || res.status);
      }
      toast(method === 'POST' ? `Added ${value}` : `Removed ${value}`);
      loadWatchlists();
    } catch (e) {
      toast(String(e.message) === 'list_full' ? 'That list is full (40 at most).' : 'Couldn’t save that. Try again when online.');
    }
  }

  function applyTheme(t) {
    store.set('bd-theme-v', t);
    try { localStorage.setItem('bd-theme', t); } catch { /* ignore */ }
    if (t === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
  }

  function route() {
    closeSheet();
    const name = decodeURIComponent((location.hash || '#front').slice(1));
    const next = TABS.includes(name) || ['saved', 'settings', 'briefing'].includes(name) || /^read\/[\w-]{1,64}$/.test(name) ? name : 'front';
    const changed = next !== current;
    current = next;
    tabsNav.querySelectorAll('a').forEach((a) => {
      if (a.dataset.tab === current) { a.setAttribute('aria-current', 'page'); a.scrollIntoView({ inline: 'nearest', block: 'nearest' }); }
      else a.removeAttribute('aria-current');
    });
    if (changed && window.scrollY > 200) window.scrollTo(0, document.querySelector('.tabs').offsetTop);
    if (!TABS.includes(current)) view.className = '';
    if (current.startsWith('read/')) showReader(current.slice(5));
    else if (current === 'briefing') showBriefing();
    else if (current === 'saved') showSaved();
    else if (current === 'settings') showSettings();
    else showFeed(current);
  }

  // ---------- events ----------
  document.addEventListener('click', (e) => {
    const save = e.target.closest('[data-save]');
    if (save) { e.preventDefault(); toggleSave(save.dataset.save); return; }
    const sh = e.target.closest('[data-share]');
    if (sh) { e.preventDefault(); share(sh.dataset.share); return; }
    const more = e.target.closest('[data-more]');
    if (more) { e.preventDefault(); openSheet(more.dataset.more); return; }
    const mu = e.target.closest('[data-mute-kind]');
    if (mu) { mute(mu.dataset.muteKind, mu.dataset.muteKey); return; }
    if (e.target.closest('[data-sheet-close]') || e.target.classList.contains('sheet-wrap')) { closeSheet(); return; }
    const un = e.target.closest('[data-unmute-kind]');
    if (un) {
      post('/api/unmute', { kind: un.dataset.unmuteKind, key: un.dataset.unmuteKey })
        .then(() => { toast('Brought back'); loadLearning(); TABS.forEach((t) => localStorage.removeItem(`bd-feed-${t}`)); })
        .catch(() => toast('Couldn’t reach the newsroom. Try again when online.'));
      return;
    }
    if (e.target.closest('[data-reset]')) {
      if (!confirm('Forget every tap so far? Your saved stories, watchlists and hidden outlets stay.')) return;
      post('/api/learning/reset', {}).then(() => { toast('Starting fresh'); loadLearning(); TABS.forEach((t) => localStorage.removeItem(`bd-feed-${t}`)); })
        .catch(() => toast('Couldn’t reach the newsroom. Try again when online.'));
      return;
    }
    if (e.target.closest('[data-wx-locate]')) { locateWeather(); return; }
    const wp = e.target.closest('[data-wx-pick]');
    if (wp) { pickWeather(Number(wp.dataset.wxPick)); return; }
    if (e.target.closest('[data-push-on]')) { pushOn(); return; }
    if (e.target.closest('[data-push-off]')) { pushOff(); return; }
    if (e.target.closest('[data-push-test]')) { pushTest(); return; }
    const wd = e.target.closest('[data-watch-del]');
    if (wd) { watchChange('DELETE', wd.dataset.watchDel, wd.dataset.value); return; }
    const op = e.target.closest('a[data-open]');
    if (op) track('open', op.dataset.open); // the link still opens as normal
    const th = e.target.closest('[data-theme-opt]');
    if (th) { applyTheme(th.dataset.themeOpt); showSettings(); return; }
    if (e.target.closest('[data-update]')) { forceUpdate(); return; }
    if (e.target.closest('[data-clear]')) {
      TABS.forEach((t) => localStorage.removeItem(`bd-feed-${t}`));
      if ('caches' in window) caches.delete('bd-api');
      toast('Stored stories cleared');
    }
  });

  // Swipe left/right to move between sections; pull down at the top to refresh.
  let sx = 0, sy = 0, tracking = false, pulling = false, pullDist = 0;
  const ptr = document.getElementById('ptr');
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    tracking = !e.target.closest('.tabs, .strip, .wx-grid');
    pulling = window.scrollY <= 0;
    pullDist = 0;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!pulling) return;
    const dy = e.touches[0].clientY - sy;
    const dx = Math.abs(e.touches[0].clientX - sx);
    if (dy <= 0 || dx > dy) { ptr.style.height = '0'; pullDist = 0; return; }
    pullDist = Math.min(dy * 0.5, 80);
    ptr.style.height = `${pullDist}px`;
    ptr.firstElementChild.textContent = pullDist >= 60 ? 'Release to refresh' : 'Pull to refresh';
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (pulling && pullDist >= 60 && !loading) {
      ptr.firstElementChild.textContent = 'Refreshing…';
      const done = () => { ptr.style.height = '0'; };
      if (TABS.includes(current)) showFeed(current, { refresh: true }).then(done); else { route(); done(); }
    } else ptr.style.height = '0';
    pulling = false;
    if (tracking && Math.abs(dx) > 70 && Math.abs(dy) < 50 && TABS.includes(current)) {
      const i = TABS.indexOf(current) + (dx < 0 ? 1 : -1);
      if (i >= 0 && i < TABS.length) location.hash = TABS[i];
    }
    tracking = false;
  }, { passive: true });

  document.addEventListener('submit', (e) => {
    const wx = e.target.closest('[data-wx-search]');
    if (wx) {
      e.preventDefault();
      const q = wx.elements.q.value.trim();
      if (q.length >= 2) searchWeather(q);
      return;
    }
    const f = e.target.closest('[data-watch-add]');
    if (!f) return;
    e.preventDefault();
    const value = f.elements.value.value.trim();
    if (value) watchChange('POST', f.dataset.watchAdd, value);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
  document.addEventListener('change', (e) => {
    const el = e.target.closest('[data-alert]');
    if (el) saveAlertSetting(el);
  });

  window.addEventListener('hashchange', route);
  window.addEventListener('online', () => { flushSync(); flushEvents(); setOffline(); });
  window.addEventListener('offline', setOffline);
  function setOffline() { document.body.classList.toggle('offline', !navigator.onLine); }
  setOffline();
  // Coming back to the app after a while: fetch fresh stories.
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkVersion();
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 10 * 60 * 1000 && TABS.includes(current)) showFeed(current, { refresh: true });
  });

  if (store.get('bd-theme-v', 'system') !== 'system') applyTheme(store.get('bd-theme-v'));
  route();
  flushSync();
  flushEvents();

  if ('serviceWorker' in navigator) {
    // When a new version of the app takes over, reload once so it shows right away.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded) { reloaded = true; location.reload(); }
    });
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update()).catch(() => {}));
  }

  // Each time the app opens or comes back to the screen, compare its version with the live one;
  // if they differ, load the new version (once per version, so it can never loop).
  async function checkVersion() {
    if (IS_DEV || !navigator.onLine) return;
    try {
      const res = await fetch('/version.json', { cache: 'no-store' });
      if (!res.ok) return;
      const { version } = await res.json();
      if (!version || version === APP_VERSION) return;
      if (sessionStorage.getItem('bd-updated-to') === version) return;
      sessionStorage.setItem('bd-updated-to', version);
      forceUpdate();
    } catch { /* offline */ }
  }
  checkVersion();

  // Settings button: throw away every saved copy of the app and load the latest.
  async function forceUpdate() {
    toast('Getting the latest version…');
    try {
      if ('serviceWorker' in navigator) {
        for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
      }
      // Keep the offline copies of saved stories (bd-reader); everything else is fetched fresh.
      if ('caches' in window) for (const k of await caches.keys()) if (k !== 'bd-reader') await caches.delete(k);
      TABS.forEach((t) => localStorage.removeItem(`bd-feed-${t}`));
    } finally {
      location.replace('/?v=' + Date.now() + '#front');
    }
  }
})();

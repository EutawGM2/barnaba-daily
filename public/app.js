// Barnaba Daily front end. Plain JavaScript, no build step.
(() => {
  'use strict';

  // Filled in by the deploy workflow; "__APP_VERSION__" left as-is means a local test copy.
  const APP_VERSION = '__APP_VERSION__';
  const IS_DEV = APP_VERSION.indexOf('_') === 0;
  const TABS = ['front', 'sports', 'markets', 'trade', 'local', 'film', 'tech', 'world'];
  const TAB_NAMES = { front: 'Front Page', local: 'Local', world: 'Nation & World', trade: 'The Trade', sports: 'Sports Desk', markets: 'Markets', tech: 'Tech', film: 'Film' };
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

  // Thumbnails: up to 40% of the stories in the lists get a small photo, when there is one for the story.
  // The count runs down the whole page, so photos are spread out rather than bunched in one section.
  const thumbs = { n: 0, shown: 0 };
  const resetThumbs = () => { thumbs.n = 0; thumbs.shown = 0; };
  function thumbHtml(s) {
    thumbs.n++;
    if (!/^https:\/\//.test(s.image || '') || thumbs.shown + 1 > Math.ceil(thumbs.n * 0.4)) return '';
    thumbs.shown++;
    return `<div class="thumb">${link(s, `<img src="${esc(s.image)}" alt="" loading="lazy" onerror="this.closest('.thumb').remove()">`)}</div>`;
  }

  function itemHtml(s, withSummary) {
    remember(s);
    return `<article class="item" data-source="${esc(s.source || '')}">${thumbHtml(s)}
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

  // Anne Arundel County government on the Local tab: the next public meetings, the bills before the County Council
  // (from the Council's own pages; see ingest/civic.py), and news about the county government.
  const CIVIC_LINKS = [['County Council', 'https://www.aacounty.org/county-council'],
    ['Bills', 'https://www.aacounty.org/county-council/legislation/current-legislation'],
    ['Meeting calendar', 'https://www.aacounty.org/county-council/meetings/meeting-calendar'],
    ['Watch or testify', 'https://www.aacounty.org/node/965']];

  function civicHtml(c, newsBox) {
    const meetings = (c && c.meetings) || [];
    const bills = (c && c.bills) || [];
    const news = (newsBox && newsBox.stories) || [];
    const now = Date.now() / 1000;
    const when = (t, allDay) => {
      const d = new Date(t * 1000);
      const day = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      return allDay ? day : `${day}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
    };
    const meetRows = meetings.map((m) => `<a class="ev" href="${esc(safeUrl(m.url))}" target="_blank" rel="noopener">
      <span class="ev-t">${esc(when(m.at, m.all_day).replace(/, (?=\d+:)/, ' '))}</span><span class="ev-b"><b>${esc(m.title)}</b>${m.detail ? `<span class="ev-w">${esc(m.detail)}</span>` : ''}</span></a>`).join('');
    const billRow = (b) => {
      const hearing = b.at ? (b.at > now ? `Public hearing ${when(b.at, true)}` : `Heard ${when(b.at, true)}`) : '';
      const note = [b.status, hearing].filter(Boolean).join(' · ');
      return `<a class="ev bill" href="${esc(safeUrl(b.url))}" target="_blank" rel="noopener"><span class="ev-b"><b>${esc(b.title)}</b>${note ? `<span class="ev-w">${esc(note)}</span>` : ''}</span></a>`;
    };
    const soon = bills.filter((b) => b.at && b.at > now);
    const firstBills = (soon.length ? soon : bills).slice(0, 5);
    const moreBills = bills.filter((b) => !firstBills.includes(b));
    const links = `<div class="box-links"><span class="sc">Go to</span> ${CIVIC_LINKS.map(([n, u]) =>
      `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join('')}</div>`;
    if (!meetings.length && !bills.length && !news.length) return '';
    return `<section class="section civic" aria-label="Anne Arundel County government">
      <h2 class="sc label">County Government · Anne Arundel</h2>
      ${meetRows ? `<div class="openings events"><div class="sc">Public Meetings</div>${meetRows}</div>` : ''}
      ${bills.length ? `<div class="openings events"><div class="sc">Before the County Council</div>${firstBills.map(billRow).join('')}
        ${moreBills.length ? `<details class="tdash-more"><summary>${moreBills.length} more bills and resolutions</summary>${moreBills.map(billRow).join('')}</details>` : ''}</div>` : ''}
      ${news.length ? `<div class="openings"><div class="sc">County News & Laws</div>${news.map((s) => itemHtml(s)).join('')}</div>` : ''}
      ${links}</section>`;
  }

  // Upcoming local events, grouped by day (from /api/feed: the Front Page's next week, the Local tab's next two).
  function eventsHtml(list, title, more) {
    if (!list || !list.length) return '';
    const today = new Date().toDateString();
    const tmrw = new Date(Date.now() + 86400000).toDateString();
    let day = '';
    const rows = list.map((e) => {
      const d = new Date(e.start_at * 1000);
      const key = d.toDateString();
      const head = key !== day ? `<div class="ev-day">${esc(key === today ? 'Today' : key === tmrw ? 'Tomorrow'
        : d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }))}</div>` : '';
      day = key;
      const time = e.all_day ? 'All day' : d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      const where = [e.venue, e.town && !(e.venue || '').includes(e.town) ? e.town : ''].filter(Boolean).join(', ');
      return `${head}<a class="ev${e.near ? ' near' : ''}" href="${esc(safeUrl(e.url))}" target="_blank" rel="noopener">
        <span class="ev-t">${esc(time)}</span><span class="ev-b"><b>${esc(e.title)}</b>${where ? `<span class="ev-w">${esc(where)}${e.near ? ' · near home' : ''}</span>` : ''}</span></a>`;
    }).join('');
    return `<div class="openings events"><div class="sc">${esc(title)}</div>${rows}${more || ''}</div>`;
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
    resetThumbs();
    if (!d.lead && !(d.secondary || []).length) return emptyHtml();
    let html = briefingBoxHtml(store.get('bd-briefing', null)) + leadHtml(d.lead, d.lead ? TAB_NAMES[d.lead.tab] : '') + gridHtml(d.secondary, true);
    for (const sec of d.sections || []) {
      const boxes = sec.boxes || [];
      const events = sec.tab === 'local' ? eventsHtml(d.events, 'Coming Up Around Town', '<a class="ev-more" href="#local">All events →</a>') : '';
      if (!sec.stories.length && !boxes.some((b) => b.stories.length) && !events) continue;
      html += `<section class="section d-${esc(sec.tab)}" aria-label="${esc(sec.title)}">
        <h2 class="sc label">${esc(sec.title)}${TABS.includes(sec.tab) ? ` <a class="more" href="#${esc(sec.tab)}">More →</a>` : ''}</h2>
        ${events}${sec.stories.map((s) => itemHtml(s)).join('')}
        ${boxes.map((b) => boxHtml(b)).join('')}
      </section>`;
    }
    return html + stamp(d.updated) + colophon;
  }

  const QUICK_LINKS = {
    sports: [['FanGraphs', 'https://www.fangraphs.com/'], ['PFF', 'https://www.pff.com/'], ['Subvertadown', 'https://subvertadown.com/']],
    world: [['AP News', 'https://apnews.com/']],
    local: [['Eye On Annapolis', 'https://www.eyeonannapolis.net/'], ['Severna Park Voice', 'https://severnaparkvoice.com/'],
      ['Capital Gazette', 'https://www.capitalgazette.com/'], ['AACPS', 'https://www.aacps.org/'], ['Patch', 'https://patch.com/maryland/severnapark']],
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

  // ---------- The Trade dashboard ----------
  const tradeSub = (on) => `<nav class="subtabs four" aria-label="The Trade">${[['desk', 'Dashboard', '#trade'], ['opps', 'Opportunities', '#trade/opps'],
    ['calendar', 'Calendar', '#trade/calendar'], ['events', 'Events', '#trade/events']].map(([k, n, h]) => `<a href="${h}"${k === on ? ' aria-current="page"' : ''}>${n}</a>`).join('')}</nav>`;

  // Your last visit, for "What Changed Overnight": read once per app session, then moved to now.
  let tradeSeenAt = null;
  function tradeSince() {
    if (tradeSeenAt === null) {
      tradeSeenAt = Number(localStorage.getItem('bd-trade-seen')) || 0;
      localStorage.setItem('bd-trade-seen', String(Math.floor(Date.now() / 1000)));
    }
    return tradeSeenAt;
  }

  const impactDots = (n) => (n ? `<span class="imp" title="Impact ${n} of 5" aria-label="Impact ${n} of 5">${'●'.repeat(n)}${'○'.repeat(5 - n)}</span>` : '');

  function deskItem(s, opts = {}) {
    remember(s);
    return `<div class="ti" data-source="${esc(s.source || '')}">
      <h3>${link(s, esc(s.title))}</h3>
      ${s.point && !opts.noPoint ? `<p class="tp">${esc(s.point)}</p>` : ''}
      <div class="meta"><span class="byline">${s.match ? `<span class="pri">${esc(s.match)}</span> ` : ''}${s.source ? `<b>${esc(s.source)}</b> · ` : ''}${esc(ago(s.published_at))}</span>
        ${impactDots(s.impact)}${actions(s)}</div>
    </div>`;
  }

  function deskBox(title, purpose, list, { show = 3, empty = 'Nothing new this week.', extra = '', id = '' } = {}) {
    list = list || [];
    const head = `<h2 class="sc label">${esc(title)}</h2><p class="tdash-sub">${esc(purpose)}</p>`;
    if (!list.length) return `<section class="tdash-box"${id ? ` id="${id}"` : ''}>${head}<p class="muted tdash-empty">${esc(empty)}</p>${extra}</section>`;
    const first = list.slice(0, show).map((x) => deskItem(x)).join('');
    const rest = list.slice(show);
    return `<section class="tdash-box"${id ? ` id="${id}"` : ''}>${head}${first}
      ${rest.length ? `<details class="tdash-more"><summary>${rest.length} more</summary>${rest.map((x) => deskItem(x)).join('')}</details>` : ''}${extra}</section>`;
  }

  function tradeDashHtml(desk) {
    if (!desk) return '';
    if (!desk.read) {
      return `<section class="tdash-box"><h2 class="sc label">Your Trade Dashboard</h2>
        <p class="muted">The dashboard fills in as the AI reads new trade stories, every 30 minutes. Check back soon.</p></section>`;
    }
    const since = tradeSince();
    const fresh = (desk.recent || []).filter((s) => s.fetched_at > (since || Date.now() / 1000 - 86400));
    fresh.sort((a, b) => (b.impact || 0) - (a.impact || 0) || b.fetched_at - a.fetched_at);
    const changedTitle = since ? `What Changed Since ${new Date(since * 1000).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`
      : 'What Changed Overnight';
    const opps = (desk.opportunities || []).map((o) => ({ ...o, point: o.note || o.point,
      match: `${o.typeLabel}${o.score !== null && o.score !== undefined ? ` · score ${o.score}` : ''}` }));
    const salesBtn = (desk.sales || []).length ? '<button type="button" class="btn small" data-trade-copy>Share with the team</button>' : '';
    return `<div class="tdash">
      ${deskBox("Today's Briefing", 'The most consequential industry developments of the last day and a half.', desk.briefing, { show: 10 })}
      ${deskBox(changedTitle, fresh.length ? `${fresh.length} meaningful update${fresh.length === 1 ? '' : 's'} since your last visit.` : 'Meaningful updates since your last visit.',
        fresh.slice(0, 8), { show: 4, empty: 'Nothing meaningful since your last visit.' })}
      ${deskBox('My Suppliers', 'News involving your portfolio (the suppliers and brands in Settings).', desk.suppliers, { empty: 'No news about your suppliers this week.' })}
      ${deskBox('Competitor Watch', 'Competing distributors and brands.', desk.competitors)}
      ${deskBox('Market Intelligence · MD, DC, DE', 'Licenses, openings and closings, ownership changes, new stores, developments, venues, events and local rules.', desk.market, { show: 4 })}
      ${deskBox('Consumer Trends', 'Changes in how people buy and drink.', desk.consumer)}
      ${deskBox('New Product Radar', 'Innovation, seasonal releases and packaging.', desk.products)}
      ${deskBox('Opportunities', 'Possible new suppliers, accounts and categories, best score first.', opps, { empty: 'No opportunities spotted this week.',
        extra: '<a class="more" href="#trade/opps">All opportunities and scores →</a>' })}
      ${deskBox('Risk Monitor', 'Closures, financial distress, recalls and regulatory changes.', desk.risk)}
      ${deskBox('Sales Meeting Material', 'Worth sharing with your sales team, with a talking point for each.', desk.sales, { show: 4, extra: salesBtn })}
      <details class="tdash-box opp-weights" data-news-box><summary class="sc label">How your news is weighted</summary>
        <div data-news-form><p class="muted">Loading…</p></div></details>
    </div>`;
  }

  function shareSalesNotes() {
    const d = store.get('bd-feed-trade', null);
    const list = (d && d.desk && d.desk.sales) || [];
    if (!list.length) return;
    const text = `Sales meeting notes, ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}\n\n`
      + list.map((s) => `• ${s.title}${s.point ? `\n  ${s.point}` : ''}\n  ${s.source ? `${s.source}: ` : ''}${s.url}`).join('\n\n');
    if (navigator.share) navigator.share({ title: 'Sales meeting notes', text }).catch(() => {});
    else navigator.clipboard.writeText(text).then(() => toast('Copied. Paste it into an email or text.')).catch(() => toast('Couldn’t copy.'));
  }

  // ---------- Markets ----------
  // Markets' sub-pages: News (here), and My Holdings, Index Board, This Week, Earnings and Tools (markets.js).
  const MARKETS_SUBS = [['news', '#markets', 'News'], ['holdings', '#markets/holdings', 'Holdings'], ['board', '#markets/board', 'Indexes'],
    ['week', '#markets/week', 'This Week'], ['earnings', '#markets/earnings', 'Earnings'], ['tools', '#markets/tools', 'Tools']];
  const marketsSub = (on) => `<nav class="subtabs scroll" aria-label="Markets">${MARKETS_SUBS.map(([k, h, n]) => `<a href="${h}"${on === k ? ' aria-current="page"' : ''}>${n}</a>`).join('')}</nav>`;

  // ---------- Film Desk ----------
  // Film's sub-pages: the Desk (here), and Box Office, Release Calendar and Awards (film.js).
  const FILM_SUBS = [['desk', '#film', 'News'], ['boxoffice', '#film/boxoffice', 'Box Office'], ['calendar', '#film/calendar', 'Releases'],
    ['awards', '#film/awards', 'Awards']];
  const filmSub = (on) => `<nav class="subtabs" aria-label="Film">${FILM_SUBS.map(([k, h, n]) => `<a href="${h}"${on === k ? ' aria-current="page"' : ''}>${n}</a>`).join('')}</nav>`;
  // The news sorted into beats by the AI's topic tags. A story goes under the first beat that matches its tags.
  const FILM_BEATS = [
    ['Box Office', ['box office']],
    ['Trailers', ['trailers']],
    ['Casting & New Productions', ['casting', 'upcoming productions', 'directors']],
    ['Release Date Changes', ['release dates']],
    ['Awards Season', ['awards season']],
    ['Festivals & Indie', ['festivals & indie']],
    ['Studio Business', ['studio business', 'streaming business']],
    ['Filmmakers & Behind the Scenes', ['filmmaker interviews', 'behind the scenes']],
  ];
  const trailerUrl = (s) => `https://www.youtube.com/results?search_query=${encodeURIComponent(`${s.title.replace(/\s*[|–—-]\s*[^|–—-]*$/, '')} official trailer`)}`;
  function trailerHtml(s) {
    remember(s);
    return `<article class="item film-trailer" data-source="${esc(s.source || '')}">
      <a class="play" href="${esc(trailerUrl(s))}" target="_blank" rel="noopener" data-open="${esc(s.id)}" aria-label="Watch on YouTube">
        ${/^https:\/\//.test(s.image || '') ? `<img src="${esc(s.image)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span aria-hidden="true">▶</span></a>
      <h3>${link(s, esc(s.title))}</h3>
      <div class="meta">${byline(s)}${actions(s)}</div>
    </article>`;
  }
  function filmBeatsHtml(list) {
    const groups = FILM_BEATS.map(() => []);
    const rest = [];
    for (const s of list) {
      const tags = (s.tags || '').split(',');
      const i = FILM_BEATS.findIndex(([, t]) => t.some((x) => tags.includes(x)));
      (i >= 0 ? groups[i] : rest).push(s);
    }
    let html = '';
    FILM_BEATS.forEach(([title], i) => {
      const g = groups[i];
      if (!g.length) return;
      const item = title === 'Trailers' ? trailerHtml : (s) => itemHtml(s, false);
      const more = g.slice(4);
      html += `<section class="section film-beat" aria-label="${esc(title)}"><h2 class="sc label">${esc(title)}</h2>
        ${title === 'Trailers' ? `<div class="trailer-row" data-noswipe>${g.slice(0, 8).map(item).join('')}</div>` : g.slice(0, 4).map(item).join('')}
        ${title !== 'Trailers' && more.length ? `<details class="tdash-more"><summary>${more.length} more</summary>${more.map(item).join('')}</details>` : ''}</section>`;
    });
    if (rest.length) html += `<section class="section" aria-label="More film news"><h2 class="sc label">More Film News</h2>${rest.slice(0, 12).map((s) => itemHtml(s, true)).join('')}</section>`;
    return html;
  }

  function renderTab(tab, d) {
    resetThumbs();
    const boxes = d.boxes || [];
    const sub = tab === 'sports' ? sportsSub('news') : tab === 'trade' ? tradeSub('desk') + tradeDashHtml(d.desk) : tab === 'film' ? filmSub('desk') : tab === 'markets' ? marketsSub('news') : '';
    if (!d.lead && !(d.stories || []).length && !boxes.some((b) => b.stories.length)) return sub + quickLinks(tab) + emptyHtml();
    let html = sub + quickLinks(tab) + leadHtml(d.lead, TAB_NAMES[tab]) + gridHtml(d.secondary, false)
      + (tab === 'local' ? civicHtml(d.civic, boxes.find((b) => b.title.startsWith('County Government'))) + eventsHtml(d.events, 'Coming Up Around Town') : '');
    for (const b of boxes) {
      if (tab === 'local' && b.title.startsWith('County Government')) continue; // shown in civicHtml
      const box = boxHtml(b, true);
      if (box) html += `<section class="section" aria-label="${esc(b.title)}">${box}</section>`;
    }
    if (tab === 'film') html += filmBeatsHtml(d.stories || []);
    else if ((d.stories || []).length) {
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
    const liveP = STRIP_TABS.includes(tab) || tab === 'local' ? loadLive(refresh) : null;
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
    view.innerHTML = (tab === 'front' || tab === 'local' ? weatherHtml(live && live.weather, tab === 'local') : '') + stripHtml(tab, live) +
      (tab === 'front' ? renderFront(data) : renderTab(tab, data));
    if (tab === 'local') nwsWords();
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

  // words: the Local tab also shows the National Weather Service forecast in words (filled in by nwsWords) and each
  // alert's full headline.
  function weatherHtml(w, words) {
    if (!w || !w.current || w.current.temp === null) return words ? '<section class="weather" aria-label="Weather"><div id="nws-words"></div></section>' : '';
    const c = w.current;
    const today = (w.days || [])[0] || {};
    const alerts = (w.alerts || []).map((a) => `<div class="wx-alert">⚠\uFE0E ${esc(a.event)}${a.ends ? ` until ${esc(new Date(a.ends).toLocaleString('en-US',
      { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }))}` : ''}${words && a.headline
      ? `<span class="wx-alert-h">${esc(a.headline)}</span>` : ''}</div>`).join('');
    // Chance of rain: blue text with a small bar.
    const pop = (p) => (p ? `<div class="wx-s pop">${esc(p)}%<i style="width:${Math.min(100, Math.max(8, p))}%"></i></div>` : '<div class="wx-s">&nbsp;</div>');
    const cell = (label, glyph, main, p) => `<div class="wx-cell"><div class="wx-l">${esc(label)}</div><div class="wx-g">${glyph}</div>
      <div class="wx-m">${main}</div>${pop(p)}</div>`;
    const hours = (w.hours || []).map((h) => cell(hourLabel(h.time), wxGlyph(h.code, h.day), temp(h.temp), h.pop));
    const days = (w.days || []).slice(1, 4).map((d) => cell(dayLabel(d.date), wxGlyph(d.code), `${temp(d.hi)} <span class="lo">${temp(d.lo)}</span>`, d.pop));
    return `<section class="weather wx-${wxKind(c.code, c.day)}" aria-label="Weather">
      <div class="wx-head"><span class="sc">Weather · ${esc(w.place || '')}</span><a class="more" href="#weather">Full forecast ›</a></div>
      <div class="wx-now">
        <div class="wx-temp">${wxGlyph(c.code, c.day)}<span class="${tempClass(c.temp)}">${esc(c.temp)}°</span></div>
        <div class="wx-desc"><b>${esc(c.text)}</b>, feels like ${temp(c.feels)}<br>
          High ${temp(today.hi)} · Low ${temp(today.lo)}${today.pop ? ` · <span class="pop-t">${esc(today.pop)}% chance of rain</span>` : ''}${c.wind ? ` · Wind ${esc(c.wind)} mph` : ''}</div>
      </div>
      ${alerts}
      ${hours.length ? `<div class="wx-grid">${hours.join('')}</div>` : ''}
      ${days.length ? `<div class="wx-grid wx-days">${days.join('')}</div>` : ''}
      ${words ? '<div id="nws-words"></div>' : ''}
    </section>`;
  }

  // The National Weather Service forecast in words (tonight, tomorrow ...) for the weather location. The phone asks
  // weather.gov directly (free, no key); the forecast office's address is kept, and the forecast for 30 minutes.
  async function nwsWords() {
    const draw = (f) => {
      const el = document.getElementById('nws-words');
      if (!el || !f || !f.periods || !f.periods.length) return;
      const p = (x) => `<p><b>${esc(x.name)}:</b> ${esc(x.text)}</p>`;
      el.innerHTML = `<div class="nws-words"><div class="sc">National Weather Service</div>${f.periods.slice(0, 2).map(p).join('')}
        ${f.periods.length > 2 ? `<details class="tdash-more"><summary>The next few days</summary>${f.periods.slice(2, 8).map(p).join('')}</details>` : ''}</div>`;
    };
    let place = null;
    try { place = JSON.parse(localStorage.getItem('bd-wx-place')); } catch { /* none */ }
    if (!place) {
      try { ({ place } = await (await fetch('/api/weather/place')).json()); } catch { /* offline */ }
    }
    if (!place || place.lat === undefined) return;
    const key = `${Number(place.lat).toFixed(4)},${Number(place.lon).toFixed(4)}`;
    const saved = store.get('bd-nws-words', null);
    if (saved && saved.key === key) draw(saved);
    if (saved && saved.key === key && Date.now() - saved.at < 30 * 60 * 1000) return;
    const NWS = { headers: { Accept: 'application/geo+json' } };
    try {
      let office = saved && saved.key === key ? saved.office : null;
      if (!office) {
        const pt = await (await fetch(`https://api.weather.gov/points/${key}`, NWS)).json();
        office = pt.properties && pt.properties.forecast;
      }
      if (!office) return;
      const fc = await (await fetch(office, NWS)).json();
      const periods = ((fc.properties && fc.properties.periods) || []).map((x) => ({ name: x.name, text: x.detailedForecast }));
      const f = { key, office, at: Date.now(), periods };
      if (periods.length) { store.set('bd-nws-words', f); draw(f); }
    } catch { /* outside the US, or offline: the forecast above is enough */ }
  }

  // ---------- live strip: scores, lines, index levels, prices ----------
  const STRIP_TABS = ['front', 'sports', 'markets'];

  async function loadLive(fresh) {
    try {
      const res = await fetch('/api/live', { cache: fresh ? 'no-cache' : 'default' });
      if (!res.ok) throw new Error(res.status);
      store.set('bd-live', await res.json());
    } catch { /* keep the last copy */ }
    severeBanner();
  }

  // Severe weather banner above every tab, while the National Weather Service has a warning, watch or advisory out.
  function severeBanner() {
    const el = document.getElementById('wx-banner');
    if (!el) return;
    const live = store.get('bd-live', null);
    const alerts = ((live && live.weather && live.weather.alerts) || [])
      .filter((a) => !a.ends || new Date(a.ends).getTime() > Date.now());
    if (!alerts.length || /^weather/.test(current || '')) { el.hidden = true; el.innerHTML = ''; return; }
    const worst = alerts.find((a) => /Extreme|Severe/.test(a.severity || '')) || alerts[0];
    el.className = /Warning/.test(worst.event || '') ? 'warn' : '';
    el.innerHTML = `<a href="#weather">⚠\uFE0E <b>${esc(worst.event)}</b>${alerts.length > 1 ? ` and ${alerts.length - 1} more` : ''} · details ›</a>`;
    el.hidden = false;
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

  // Text size: every font size in app.css is multiplied by --fs. Kept on this phone; index.html applies it before the first paint.
  const TEXT_SIZES = [['0.9', 'Smaller'], ['1', 'Standard'], ['1.15', 'Larger'], ['1.3', 'Largest']];
  const textSize = () => { try { return localStorage.getItem('bd-text') || '1'; } catch { return '1'; } };
  function setTextSize(v) {
    if (!TEXT_SIZES.some(([x]) => x === v)) v = '1';
    try { localStorage.setItem('bd-text', v); } catch { /* ignore */ }
    document.documentElement.style.setProperty('--fs', v);
  }

  function showSettings() {
    const theme = store.get('bd-theme-v', 'system');
    const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    view.innerHTML = `<h2 class="page-title">Settings</h2>
      <div class="setting"><h3 class="sc">Appearance</h3>
        <div class="seg" role="group" aria-label="Appearance">
          ${['system', 'light', 'dark'].map((t) => `<button data-theme-opt="${t}" aria-pressed="${t === theme}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}
        </div></div>
      <div class="setting"><h3 class="sc">Text size</h3>
        <div class="seg seg-text" role="group" aria-label="Text size">
          ${TEXT_SIZES.map(([v, n]) => `<button data-text-size="${v}" aria-pressed="${v === textSize()}" style="font-size:${Math.round(16 * v)}px">${n}</button>`).join('')}
        </div><p class="muted" style="margin-top:8px">Changes the size of the words throughout the app, on this phone.</p></div>
      <div id="wx-box" class="setting"><h3 class="sc">Weather location</h3><p class="muted">Loading…</p></div>
      <div id="alert-box" class="setting"><h3 class="sc">Line-move alerts</h3><p class="muted">Loading…</p></div>
      ${standalone ? '' : `<div class="setting"><h3 class="sc">Add to Home Screen</h3>
        <p>In Safari, tap the Share button, then “Add to Home Screen”. Barnaba Daily then opens full screen like an app.</p></div>`}
      <div class="setting"><h3 class="sc">Rolled-up sections</h3>
        <p style="margin-bottom:10px">Tap a section’s heading on any tab to roll it up, and tap it again to open it. This phone remembers which ones you rolled up.</p>
        <button class="btn" data-unfold>Open every section</button></div>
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
    ['supplier', 'Suppliers & brands', 'a brand or supplier'], ['distributor', 'Competing distributors', 'a distributor'], ['competitor', 'Competing brands', 'a brand'],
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

  // ---------- scores (Sports Desk → Scores) ----------
  // ESPN's scoreboards and box scores come through the Worker untouched (/api/sports/…); this turns them into pages.
  const LEAGUES = [['nfl', 'NFL'], ['mlb', 'MLB'], ['nba', 'NBA'], ['nhl', 'NHL'], ['ncaaf', 'NCAA FB'], ['ncaab', 'NCAA BB'], ['usmnt', 'USMNT']];
  const LEAGUE_NAME = Object.fromEntries(LEAGUES);
  const FOOTBALL = ['nfl', 'ncaaf'];
  const BOARD_EXTRA = { ncaaf: 'groups=80&limit=300', ncaab: 'groups=50&limit=300' }; // all FBS / all Division I games
  const USA = '660'; // ESPN's id for the US men's national team
  const USA_COMPS = ['fifa.world', 'fifa.worldq.concacaf', 'concacaf.nations.league', 'concacaf.gold', 'fifa.friendly'];
  const SCORES_RE = /^scores(\/(nfl|mlb|nba|nhl|ncaaf|ncaab|usmnt))?$/;
  const BOX_RE = /^box\/((nfl|mlb|nba|nhl|ncaaf|ncaab)|usmnt\/[a-z.]{3,40})\/\d{1,12}$/;
  let scoresTimer = null;
  let scoresPick = null; // the day or week you stepped to: { league, date } or { league, week, seasontype }
  let boardNav = null;
  let boxSide = null;

  const isScores = (r) => SCORES_RE.test(r || '') || BOX_RE.test(r || '');
  const SPORTS_SUBS = [['news', '#sports', 'Headlines'], ['scores', '#scores', 'Scores'], ['gameday', '#sports/gameday', 'Game Day'], ['betting', '#sports/betting', 'Betting'], ['weather', '#sports/weather', 'Weather']];
  const sportsSub = (on) => `<nav class="subtabs" aria-label="Sports Desk">${SPORTS_SUBS.map(([k, h, n]) => `<a href="${h}"${on === k ? ' aria-current="page"' : ''}>${n}</a>`).join('')}</nav>`;
  const leagueChips = (on) => `<nav class="sb-leagues" aria-label="Leagues">${LEAGUES.map(([k, n]) =>
    `<a href="#scores/${k}"${k === on ? ' aria-current="page"' : ''}>${esc(n)}</a>`).join('')}</nav>`;
  const hex = (c) => (/^[0-9a-f]{6}$/i.test(c || '') ? ` style="--tc:#${c}"` : '');
  const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const fromYmd = (s) => new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));
  const scoreOf = (x) => (x && typeof x.score === 'object' ? x.score?.displayValue : x?.score);
  const recordOf = (x) => { const r = (x.records || x.record || [])[0]; return (r && (r.summary || r.displayValue)) || ''; };

  function stopScoresTimer() { clearInterval(scoresTimer); scoresTimer = null; }
  function keepFresh(on, fn) {
    stopScoresTimer();
    if (on) scoresTimer = setInterval(() => { if (!document.hidden && isScores(current)) fn(); }, 30000);
  }

  function startText(iso) {
    const d = new Date(iso);
    if (Number.isNaN(+d)) return '';
    const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
    if (days === 0) return time;
    if (days === 1) return `Tomorrow ${time}`;
    if (days > 1 && days < 7) return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${time}`;
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(Math.abs(days) > 300 ? { year: 'numeric' } : {}) });
  }
  const dayText = (iso) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

  async function myTeams() {
    let t = store.get('bd-myteams', null);
    if (!t || Date.now() - t.at > 6 * 3600e3) {
      try {
        const { lists } = await (await fetch('/api/watchlists')).json();
        t = { at: Date.now(), names: [...(lists.nfl || []), ...(lists.mlb || []), ...(lists.soccer || [])].map((s) => s.toLowerCase().trim()) };
        store.set('bd-myteams', t);
      } catch { t = t || { names: [] }; }
    }
    return t.names;
  }
  function isMine(team, names) {
    if (!team) return false;
    const c = [team.displayName, team.shortDisplayName, team.name, team.location, team.abbreviation].filter(Boolean).map((s) => s.toLowerCase());
    return names.some((n) => c.includes(n) || (n === 'usmnt' && team.id === USA));
  }

  function parseGame(e, league) {
    const c = (e.competitions || [])[0];
    if (!c || !(c.competitors || []).length) return null;
    const type = (c.status || e.status || {}).type || {};
    const sit = c.situation || {};
    const side = (x) => {
      const t = x.team || {};
      return {
        id: t.id, team: t, name: t.shortDisplayName || t.displayName || t.abbreviation || '', color: t.color,
        score: scoreOf(x), winner: x.winner, record: recordOf(x),
        rank: x.curatedRank && x.curatedRank.current < 99 ? x.curatedRank.current : null,
      };
    };
    const home = c.competitors.find((x) => x.homeAway === 'home') || c.competitors[0];
    const away = c.competitors.find((x) => x.homeAway === 'away') || c.competitors[1] || c.competitors[0];
    const odds = (c.odds || [])[0];
    return {
      id: e.id, league, date: e.date || c.date, state: type.state || 'pre', detail: type.shortDetail || type.detail || '',
      home: side(home), away: side(away),
      tv: (c.broadcasts || []).flatMap((b) => b.names || (b.media ? [b.media.shortName] : []))[0] || '',
      line: odds ? [odds.details, odds.overUnder ? `O/U ${odds.overUnder}` : ''].filter(Boolean).join(' · ') : '',
      sit: type.state === 'in' ? (sit.downDistanceText || (sit.outs != null ? `${sit.outs} out${sit.outs === 1 ? '' : 's'}` : '')) : '',
      poss: type.state === 'in' ? sit.possession : null,
      bases: type.state === 'in' && sit.outs != null ? [sit.onFirst, sit.onSecond, sit.onThird] : null,
      note: ((c.notes || [])[0] || {}).headline || '',
    };
  }

  const basesSvg = (b) => `<svg class="bases" viewBox="0 0 34 22" width="34" height="22" aria-label="Runners on base">${[[25, 13, b[0]], [17, 5, b[1]], [9, 13, b[2]]]
    .map(([x, y, on]) => `<rect x="-4" y="-4" width="8" height="8" transform="translate(${x} ${y}) rotate(45)"${on ? ' class="on"' : ''}/>`).join('')}</svg>`;

  function gameCard(g, mine) {
    const pre = g.state === 'pre', live = g.state === 'in', post = g.state === 'post';
    const up = (a, b) => !pre && a.score !== '' && b.score !== '' && Number(a.score) > Number(b.score);
    const row = (t, o) => `<div class="sb-row${post && (t.winner ?? up(t, o)) ? ' win' : ''}">
      <span class="tm"${hex(t.color)}>${t.rank ? `<i class="rk">${t.rank}</i>` : ''}${esc(t.name)}${g.poss && g.poss === t.id ? '<i class="poss" aria-label="has the ball"> ●</i>' : ''}</span>
      ${t.record ? `<span class="rec">${esc(t.record)}</span>` : ''}<b>${pre ? '' : esc(t.score ?? '')}</b></div>`;
    let when = pre ? startText(g.date) : g.detail;
    if (post && (FOOTBALL.includes(g.league) || g.league === 'usmnt')) when += ` · ${new Date(g.date).toLocaleDateString('en-US', g.league === 'usmnt' ? { month: 'short', day: 'numeric' } : { weekday: 'short' })}`;
    const sub = live ? g.sit : pre ? [g.tv, g.line].filter(Boolean).join(' · ') : '';
    const href = g.league === 'usmnt' ? `#box/usmnt/${g.comp}/${g.id}` : `#box/${g.league}/${g.id}`;
    return `<a class="sb-game ${g.state}${mine ? ' mine' : ''}" href="${esc(href)}">
      <div class="sb-teams">${g.note ? `<div class="sb-note">${esc(g.note)}</div>` : ''}${row(g.away, g.home)}${row(g.home, g.away)}</div>
      <div class="sb-stat"><div class="sb-when">${esc(when)}</div>${sub ? `<div class="sb-sub">${esc(sub)}</div>` : ''}${g.bases ? basesSvg(g.bases) : ''}</div></a>`;
  }

  async function loadBoard(league, pick) {
    if (league === 'usmnt') return loadUsmnt();
    const q = new URLSearchParams(BOARD_EXTRA[league] || '');
    q.set('league', league);
    if (pick && pick.date) q.set('dates', pick.date);
    if (pick && pick.week) { q.set('week', pick.week); q.set('seasontype', pick.seasontype); }
    const res = await fetch(`/api/sports/scoreboard?${q}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status);
    const d = await res.json();
    return { games: (d.events || []).map((e) => parseGame(e, league)).filter(Boolean), nav: navFor(league, d, pick) };
  }

  // The ‹ › bar: weeks for football (from ESPN's calendar), game days for the rest.
  function navFor(league, d, pick) {
    const cal = ((d.leagues || [])[0] || {}).calendar || [];
    if (FOOTBALL.includes(league)) {
      const flat = [];
      for (const s of cal) if (s.value !== '4') for (const e of s.entries || []) flat.push({ seasontype: s.value, week: e.value, label: e.label });
      const st = String(pick ? pick.seasontype : (d.season || {}).type || ''), wk = String(pick ? pick.week : (d.week || {}).number || '');
      const i = flat.findIndex((x) => x.seasontype === st && x.week === wk);
      const label = i >= 0 ? flat[i].label : (wk ? `Week ${wk}` : 'This week');
      return { label, prev: i > 0 ? flat[i - 1] : null, next: i >= 0 && i < flat.length - 1 ? flat[i + 1] : null, picked: !!pick };
    }
    const shown = pick ? pick.date : (((d.day || {}).date || '').replace(/-/g, '') || ymd(new Date()));
    const days = cal.filter((x) => typeof x === 'string').map((x) => x.slice(0, 10).replace(/-/g, ''));
    const today = ymd(new Date());
    const step = (n) => { const t = fromYmd(shown); t.setDate(t.getDate() + n); return ymd(t); };
    const prev = days.length ? days.filter((x) => x < shown).pop() : step(-1);
    const next = days.length ? days.find((x) => x > shown) : step(1);
    const near = (n) => { const t = new Date(); t.setDate(t.getDate() + n); return ymd(t); };
    const name = { [today]: 'Today', [near(-1)]: 'Yesterday', [near(1)]: 'Tomorrow' }[shown] || '';
    const label = `${name ? `${name} · ` : ''}${fromYmd(shown).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`;
    return { label, prev: prev ? { date: prev } : null, next: next ? { date: next } : null, picked: !!pick && shown !== today };
  }

  // The USMNT has no scoreboard of its own: its season schedule in each competition, put together.
  async function loadUsmnt() {
    const got = await Promise.allSettled(USA_COMPS.map((c) =>
      fetch(`/api/sports/schedule?league=soccer:${c}&team=${USA}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null))));
    if (!got.some((r) => r.status === 'fulfilled' && r.value)) throw new Error('offline');
    const seen = new Set();
    const games = [];
    got.forEach((r, i) => {
      for (const e of (r.status === 'fulfilled' && r.value && r.value.events) || []) {
        if (seen.has(e.id)) continue;
        seen.add(e.id);
        const g = parseGame(e, 'usmnt');
        if (!g) continue;
        const lg = e.league || {};
        g.comp = lg.slug || USA_COMPS[i];
        g.note = lg.isTournament && e.seasonType ? `${lg.name} · ${e.seasonType.name}` : (lg.name || '');
        games.push(g);
      }
    });
    games.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return { games, usmnt: true, nav: null };
  }

  function boardHtml(league, b, names) {
    let html = '';
    if (b.nav) {
      html += `<div class="sb-nav"><button type="button" data-sb-step="prev" aria-label="Earlier"${b.nav.prev ? '' : ' disabled'}>‹</button>
        <div class="lbl">${esc(b.nav.label)}${b.nav.picked ? ' <button type="button" class="sb-now" data-sb-step="now">Back to now</button>' : ''}</div>
        <button type="button" data-sb-step="next" aria-label="Later"${b.nav.next ? '' : ' disabled'}>›</button></div>`;
    }
    const games = b.games || [];
    const mine = (g) => !b.usmnt && (isMine(g.home.team, names) || isMine(g.away.team, names));
    const group = (title, list) => (list.length ? `<section class="sb-group" aria-label="${esc(title)}"><h3 class="sc label">${esc(title)}</h3>
      ${list.map((g) => gameCard(g, mine(g))).join('')}</section>` : '');
    if (b.usmnt) {
      const live = games.filter((g) => g.state === 'in');
      const next = games.filter((g) => g.state === 'pre').slice(0, 4);
      const done = games.filter((g) => g.state === 'post').reverse().slice(0, 12);
      html += group('Live now', live) + group('Coming up', next) + group('Results', done);
      return html || '<div class="empty">No US men\'s national team games found right now.</div>';
    }
    if (!games.length) return `${html}<div class="empty">No ${esc(LEAGUE_NAME[league])} games ${b.nav && b.nav.label.startsWith('Today') ? 'today' : 'on this date'}. Use ‹ › to look at other days.</div>`;
    const yours = games.filter(mine);
    const rest = games.filter((g) => !mine(g));
    html += group('Your teams', yours) + group('Live now', rest.filter((g) => g.state === 'in'))
      + group('Coming up', rest.filter((g) => g.state === 'pre')) + group('Final', rest.filter((g) => g.state === 'post'));
    return html;
  }

  async function showScores(league, quiet) {
    league = league || store.get('bd-league', 'nfl');
    store.set('bd-league', league);
    const pick = scoresPick && scoresPick.league === league ? scoresPick : null;
    const here = current;
    const head = sportsSub('scores') + leagueChips(league);
    const cached = !pick && store.get(`bd-sb-${league}`, null);
    if (!quiet) view.innerHTML = head + (cached ? boardHtml(league, cached, store.get('bd-myteams', { names: [] }).names) : '<div class="empty">Loading scores…</div>');
    const [names, b] = await Promise.all([myTeams(), loadBoard(league, pick).catch(() => null)]);
    if (current !== here) return;
    if (!b) {
      if (!cached) view.innerHTML = `${head}<div class="empty">Can't reach the scores right now. Pull down to try again.</div>`;
      else if (!quiet) toast('Offline: showing the last scores loaded');
      return;
    }
    if (!pick) store.set(`bd-sb-${league}`, b);
    boardNav = b.nav;
    const y = window.scrollY;
    view.innerHTML = head + boardHtml(league, b, names);
    if (quiet) window.scrollTo(0, y);
    view.querySelector('.sb-leagues [aria-current]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    keepFresh(b.games.some((g) => g.state === 'in'), () => showScores(league, true));
  }

  function stepScores(dir) {
    const league = store.get('bd-league', 'nfl');
    if (dir === 'now') scoresPick = null;
    else if (boardNav && boardNav[dir]) scoresPick = { league, ...boardNav[dir] };
    else return;
    showScores(league);
  }

  // ---------- box score ----------
  async function showBox(route, quiet) {
    const parts = route.split('/');
    const league = parts[1], id = parts[parts.length - 1];
    const lg = league === 'usmnt' ? `soccer:${parts[2]}` : league;
    const head = `${sportsSub('scores')}<a class="back" href="#scores/${esc(league)}">‹ ${esc(LEAGUE_NAME[league])} scores</a>`;
    if (!quiet) view.innerHTML = `${head}<div class="empty">Loading the box score…</div>`;
    let d = null;
    try {
      const res = await fetch(`/api/sports/summary?league=${encodeURIComponent(lg)}&event=${id}`, { cache: 'no-store' });
      if (res.ok) d = await res.json();
    } catch { /* offline */ }
    if (current !== route) return;
    if (!d || !d.header) {
      if (!quiet) view.innerHTML = `${head}<div class="empty">Can't reach the box score right now. Pull down to try again.</div>`;
      return;
    }
    const y = window.scrollY;
    view.innerHTML = head + boxScoreHtml(league, d, await myTeams());
    if (quiet) window.scrollTo(0, y);
    const state = ((((d.header.competitions || [])[0] || {}).status || {}).type || {}).state;
    keepFresh(state === 'in', () => showBox(route, true));
  }

  const GROUP_NAMES = {
    passing: 'Passing', rushing: 'Rushing', receiving: 'Receiving', fumbles: 'Fumbles', defensive: 'Defense', interceptions: 'Interceptions',
    kickReturns: 'Kick returns', puntReturns: 'Punt returns', kicking: 'Kicking', punting: 'Punting', batting: 'Batting', pitching: 'Pitching',
    forwards: 'Forwards', defenses: 'Defense', defensemen: 'Defense', defense: 'Defense', goalies: 'Goalies', goalie: 'Goalies',
  };
  const SOCCER_STATS = [['possessionPct', 'Possession'], ['totalShots', 'Shots'], ['shotsOnTarget', 'Shots on goal'], ['wonCorners', 'Corner kicks'],
    ['foulsCommitted', 'Fouls'], ['yellowCards', 'Yellow cards'], ['redCards', 'Red cards'], ['offsides', 'Offsides'], ['saves', 'Saves'],
    ['totalPasses', 'Passes'], ['passPct', 'Pass completion']];

  function boxScoreHtml(league, d, names) {
    const comp = (d.header.competitions || [])[0] || {};
    const type = (comp.status || {}).type || {};
    const pre = type.state === 'pre', live = type.state === 'in', post = type.state === 'post';
    const cps = comp.competitors || [];
    const home = cps.find((x) => x.homeAway === 'home') || cps[0] || {};
    const away = cps.find((x) => x.homeAway === 'away') || cps[1] || {};
    const sides = [away, home];
    const T = (x) => x.team || {};
    const abbr = (x) => T(x).abbreviation || T(x).shortDisplayName || '';
    const soccer = league === 'usmnt';
    const college = league === 'ncaaf' || league === 'ncaab';
    // Short names: "Hornets" for the pros, "Sacred Heart" for colleges, "USA" for soccer.
    const short = (x) => T(x).shortDisplayName || (college ? T(x).nickname || T(x).location : T(x).name) || T(x).displayName || abbr(x);

    // Big score header
    const teamBlock = (x) => {
      const logo = T(x).logo || ((T(x).logos || [])[0] || {}).href;
      const rank = x.rank || (x.curatedRank && x.curatedRank.current < 99 ? x.curatedRank.current : null);
      return `<div class="bx-team${post && x.winner ? ' win' : ''}"${hex(T(x).color)}>
        <div class="bx-logo">${logo ? `<img src="${esc(safeUrl(logo))}" alt="" width="44" height="44" loading="lazy" onerror="this.remove()">` : ''}</div>
        <div class="bx-name">${rank ? `<i class="rk">${esc(rank)}</i>` : ''}${esc(short(x))}</div>
        <div class="bx-rec">${esc(recordOf(x))}</div>
        <div class="bx-score">${pre ? '' : esc(scoreOf(x) ?? '')}</div></div>`;
    };
    const status = pre ? `${dayText(comp.date || d.header.competitions[0].date)}<br>${startText(comp.date)}` : esc(type.shortDetail || type.detail || '');
    let html = `<div class="bx${live ? ' live' : ''}"><div class="bx-head">${teamBlock(away)}<div class="bx-mid">${pre ? status : `<span class="bx-status">${status}</span>`}</div>${teamBlock(home)}</div>`;

    const info = d.gameInfo || {};
    const venue = info.venue ? [info.venue.fullName, [info.venue.address?.city, info.venue.address?.state].filter(Boolean).join(', ')].filter(Boolean).join(' · ') : '';
    const tv = ((comp.broadcasts || [])[0] || {}).media?.shortName || '';
    const pc = (d.pickcenter || [])[0];
    const line = pre && pc ? [pc.details, pc.overUnder ? `O/U ${pc.overUnder}` : ''].filter(Boolean).join(' · ') : '';
    const meta = [venue, tv, line].filter(Boolean).join(' · ');
    if (meta) html += `<div class="bx-meta">${esc(meta)}</div>`;

    // Line score
    const ls = (x) => (x.linescores || []).map((l) => l.displayValue ?? l.value ?? '');
    const hockey = league === 'nhl';
    const base = soccer ? 2 : league === 'mlb' ? 9 : league === 'ncaab' ? 2 : hockey ? 3 : 4;
    // NHL regular season: one 5-minute overtime, then a shootout. Playoffs: 20-minute overtimes until someone scores.
    const nhlShootout = hockey && ((d.header || {}).season || {}).type !== 3;
    const played = Math.max(0, ...sides.map((x) => ls(x).length));
    const n = played ? Math.max(played, base) : 0; // all four quarters (nine innings…) from the start
    if (!pre && n) {
      const hd = Array.from({ length: n }, (_, i) => (soccer ? (i < 2 ? `${i + 1}H` : i < 4 ? `ET${i - 1}` : 'PK') : league === 'mlb' || i < base ? i + 1 : i === base ? 'OT' : nhlShootout ? 'SO' : `${i - base + 1}OT`));
      const extra = league === 'mlb' ? ['R', 'H', 'E'] : ['T'];
      const vals = (x) => (league === 'mlb' ? [scoreOf(x), x.hits, x.errors] : [scoreOf(x)]);
      html += `<div class="bx-scroll"><table class="bx-t bx-line"><thead><tr><th></th>${hd.map((h) => `<th>${esc(h)}</th>`).join('')}${extra.map((h) => `<th class="tot">${h}</th>`).join('')}</tr></thead>
        <tbody>${sides.map((x) => `<tr><td><span class="tm"${hex(T(x).color)}>${esc(abbr(x))}</span></td>${Array.from({ length: n }, (_, i) => `<td>${esc(ls(x)[i] ?? '')}</td>`).join('')}${vals(x).map((v) => `<td class="tot">${esc(v ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    }

    // Scoring summary (football) or goals and cards (soccer)
    // Hockey summaries have no scoringPlays list: the goals are the scoring plays in the full play-by-play.
    const plays = d.scoringPlays || (hockey ? (d.plays || []).filter((p) => p.scoringPlay) : []);
    if (plays.length) {
      const hockeyPer = (n) => (n <= 3 ? `P${n || ''}` : n === 4 ? 'OT' : nhlShootout ? 'SO' : `${n - 3}OT`);
      const per = league === 'mlb' ? (p) => `${p.period?.type === 'Top' ? 'Top' : 'Bot'} ${p.period?.number || ''}`
        : hockey ? (p) => `${hockeyPer(p.period?.number)} ${p.clock?.displayValue || ''}` : (p) => `${p.period?.number > 4 ? 'OT' : `Q${p.period?.number || ''}`} ${p.clock?.displayValue || ''}`;
      html += `<h3 class="sc label">Scoring</h3><ol class="bx-plays">${plays.map((p) => `<li>
        <div class="bp-when"><span class="tm"${hex((p.team && sides.find((x) => T(x).id === p.team.id)?.team?.color) || '')}>${esc(p.team?.abbreviation || abbr(sides.find((x) => T(x).id === p.team?.id) || {}))}</span> ${esc(per(p))} · ${esc([p.type?.text, p.strength && !/even/i.test(p.strength.text || '') ? p.strength.text : ''].filter(Boolean).join(' · '))}</div>
        <div class="bp-text">${esc(p.text || '')}</div><div class="bp-score">${esc(abbr(away))} ${esc(p.awayScore ?? '')} – ${esc(abbr(home))} ${esc(p.homeScore ?? '')}</div></li>`).join('')}</ol>`;
    }
    if (soccer) {
      const evs = (d.keyEvents || []).filter((e) => e.scoringPlay || /card/i.test(e.type?.text || ''));
      if (evs.length) {
        html += `<h3 class="sc label">Goals & cards</h3><ol class="bx-plays">${evs.map((e) => {
          const who = ((e.participants || [])[0] || {}).athlete?.displayName || '';
          const kind = e.scoringPlay ? 'goal' : /red/i.test(e.type.text) ? 'red' : 'yellow';
          const team = sides.find((x) => T(x).id === e.team?.id);
          return `<li class="ke ke-${kind}"><div class="bp-when"><span class="ke-ic" aria-hidden="true"></span>${esc(e.clock?.displayValue || '')} · ${esc(e.type?.text || '')}${team ? ` · ${esc(abbr(team))}` : ''}</div>
            <div class="bp-text">${esc(who || e.text || '')}</div></li>`;
        }).join('')}</ol>`;
      }
    }

    if (pre) {
      html += '<div class="empty">The box score fills in once the game starts.</div>';
      return `${html}${espnLink(d)}</div>`;
    }

    // Team stats, side by side
    const bteams = (d.boxscore || {}).teams || [];
    const byHA = (ha) => bteams.find((t) => t.homeAway === ha) || {};
    const tA = byHA('away'), tH = byHA('home');
    const statList = (t) => (t.statistics || []).filter((s) => s.label && s.displayValue != null);
    let rows = [];
    if (soccer) {
      const get = (t, k) => (t.statistics || []).find((s) => s.name === k);
      const fmt = (s, k) => { if (!s) return ''; const v = parseFloat(s.displayValue); return /Pct$/.test(k) ? `${Math.round(v <= 1 ? v * 100 : v)}%` : s.displayValue; };
      rows = SOCCER_STATS.filter(([k]) => get(tA, k) || get(tH, k)).map(([k, label]) => [label, fmt(get(tA, k), k), fmt(get(tH, k), k)]);
    } else if (league !== 'mlb') {
      const home = new Map(statList(tH).map((s) => [s.name || s.label, s.displayValue]));
      rows = statList(tA).map((s) => [s.label, s.displayValue, home.get(s.name || s.label) ?? '']);
    }
    if (rows.length) {
      html += `<h3 class="sc label">Team stats</h3><table class="bx-t bx-team-stats"><thead><tr><th></th><th>${esc(abbr(away))}</th><th>${esc(abbr(home))}</th></tr></thead>
        <tbody>${rows.map(([l, a, h]) => `<tr><td>${esc(l)}</td><td>${esc(a)}</td><td>${esc(h)}</td></tr>`).join('')}</tbody></table>`;
    }

    // Players: one team at a time
    const players = (d.boxscore || {}).players || [];
    const rosters = soccer ? (d.rosters || []) : [];
    const has = players.length || rosters.some((r) => (r.roster || []).length);
    if (has) {
      const ids = sides.map((x) => T(x).id);
      const mineId = sides.find((x) => isMine(T(x), names));
      if (!boxSide || !ids.includes(boxSide)) boxSide = (mineId && T(mineId).id) || ids[0];
      html += `<h3 class="sc label">${soccer ? 'Lineups' : 'Players'}</h3><div class="bx-toggle" role="tablist">${sides.map((x) =>
        `<button type="button" role="tab" data-bx-side="${esc(T(x).id)}" aria-selected="${T(x).id === boxSide}">${esc(short(x))}</button>`).join('')}</div>`;
      for (const x of sides) {
        const tid = T(x).id;
        let inner = '';
        if (soccer) {
          const r = rosters.find((ro) => (ro.team || {}).id === tid);
          const list = (r && r.roster) || [];
          const ln = (p) => `<tr><td>${esc(p.jersey || '')}</td><td>${esc(p.athlete?.displayName || '')}</td><td>${esc(p.position?.abbreviation || '')}</td></tr>`;
          inner = `${r && r.formation ? `<p class="note">Formation ${esc(r.formation)}</p>` : ''}<table class="bx-t bx-lineup"><thead><tr><th>#</th><th>Starting XI</th><th>Pos</th></tr></thead><tbody>${list.filter((p) => p.starter).map(ln).join('')}</tbody></table>`;
          const subs = list.filter((p) => !p.starter && p.subbedIn);
          if (subs.length) inner += `<table class="bx-t bx-lineup"><thead><tr><th>#</th><th>Came on</th><th>Pos</th></tr></thead><tbody>${subs.map(ln).join('')}</tbody></table>`;
        } else {
          const tp = players.find((p) => (p.team || {}).id === tid) || {};
          for (const g of tp.statistics || []) {
            const ath = g.athletes || [];
            if (!ath.length) continue;
            let labels = g.labels || [];
            let pickCols = null;
            if (hockey) {
              const want = /goal/.test(g.name || '') ? ['SA', 'GA', 'SV', 'SV%', 'TOI'] : ['G', 'A', '+/-', 'SOG', 'HT', 'PIM', 'TOI'];
              pickCols = want.map((w) => labels.indexOf(w)).filter((i) => i >= 0);
              labels = pickCols.map((i) => labels[i]);
            }
            const cols = (row) => (pickCols ? pickCols.map((i) => (row || [])[i] ?? '') : row || []);
            const parts = league === 'nba' || league === 'ncaab'
              ? [['Starters', ath.filter((a) => a.starter)], ['Bench', ath.filter((a) => !a.starter)]]
              : [[GROUP_NAMES[g.name || g.type] || g.text || g.name || g.type || 'Players', ath]];
            parts.forEach(([title, list], pi) => {
              if (!list.length) return;
              const tot = pi === parts.length - 1 && cols(g.totals).some((v) => v !== '') ? `<tr class="tot"><td>Team</td>${cols(g.totals).map((v) => `<td>${esc(v)}</td>`).join('')}</tr>` : '';
              inner += `<div class="bx-scroll"><table class="bx-t bx-players"><thead><tr><th>${esc(title)}</th>${labels.map((l) => `<th>${esc(l)}</th>`).join('')}</tr></thead><tbody>
                ${list.map((a) => {
                  const nm = `${esc(a.athlete?.shortName || a.athlete?.displayName || '')}${a.position?.abbreviation && league === 'mlb' ? ` <i class="pos">${esc(a.position.abbreviation)}</i>` : ''}`;
                  if (a.didNotPlay || !(a.stats || []).length) return `<tr class="dnp"><td>${nm}</td><td colspan="${labels.length}">${esc(a.reason || 'Did not play')}</td></tr>`;
                  return `<tr><td>${nm}</td>${cols(a.stats).map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`;
                }).join('')}${tot}</tbody></table></div>`;
            });
          }
        }
        html += `<div class="bx-side" data-side="${esc(tid)}"${tid === boxSide ? '' : ' hidden'}>${inner || '<div class="empty">No player stats yet.</div>'}</div>`;
      }
    }
    return `${html}${espnLink(d)}</div>`;
  }

  function espnLink(d) {
    const l = ((d.header || {}).links || []).find((x) => (x.rel || []).includes('summary')) || ((d.header || {}).links || [])[0];
    return l && l.href ? `<p class="bx-more"><a href="${esc(safeUrl(l.href))}" target="_blank" rel="noopener">Full game page on ESPN →</a></p>` : '';
  }

  // The Weather tab lives in weather.js; #weather is the Overview, #weather/forecast the Forecast.
  const isWeather = (r) => /^weather(\/(forecast|radar|activities|travel|marine|advanced))?$/.test(r || '');
  // Sports Desk → Game Day, Betting and Weather live in sportsdesk.js.
  const isSportsPage = (r) => /^sports\/(gameday|betting(\/(nfl|ncaaf|nba|ncaab|nhl|mlb))?|weather)$/.test(r || '');
  const isSportsy = (r) => isScores(r) || isSportsPage(r);
  function showSports(force) {
    if (!window.BDSports) { view.innerHTML = `${sportsSub('')}<p class="muted">Loading…</p>`; return Promise.resolve(); }
    return Promise.resolve(window.BDSports.show(view, current.slice(7), force));
  }
  const isTradePage = (r) => /^trade\/(opps|calendar|events)$/.test(r || '');
  const isFilmPage = (r) => /^film\/(boxoffice|calendar|awards)$/.test(r || '');
  const isMarketsPage = (r) => /^markets\/(holdings|board|week|earnings|tools)$/.test(r || '');
  function showMarkets(force) {
    if (!window.BDMarkets) { view.innerHTML = `${marketsSub('')}<p class="muted">Loading…</p>`; return Promise.resolve(); }
    return Promise.resolve(window.BDMarkets.show(view, current.split('/')[1], force));
  }
  function showFilm(force) {
    if (!window.BDFilm) { view.innerHTML = `${filmSub('')}<p class="muted">Loading…</p>`; return Promise.resolve(); }
    return Promise.resolve(window.BDFilm.show(view, current.split('/')[1], force));
  }
  function showWeather(force) {
    if (!window.BDWeather) { view.innerHTML = '<p class="muted">Loading…</p>'; return Promise.resolve(); }
    return window.BDWeather.show(view, current.split('/')[1] || 'overview', force);
  }

  function route() {
    closeSheet();
    const name = decodeURIComponent((location.hash || '#front').slice(1));
    if (name === 'weather/sports') { location.replace('#sports/weather'); return; } // the page moved to the Sports Desk
    const next = TABS.includes(name) || ['saved', 'settings', 'briefing'].includes(name) || /^read\/[\w-]{1,64}$/.test(name) || isScores(name) || isSportsPage(name) || isWeather(name) || isTradePage(name) || isFilmPage(name) || isMarketsPage(name) ? name : 'front';
    const changed = next !== current;
    current = next;
    stopScoresTimer();
    if (changed && !isScores(next)) scoresPick = null;
    const navTab = isSportsy(current) ? 'sports' : isWeather(current) ? 'weather' : isTradePage(current) ? 'trade' : isFilmPage(current) ? 'film' : isMarketsPage(current) ? 'markets' : current;
    tabsNav.querySelectorAll('a').forEach((a) => {
      if (a.dataset.tab === navTab) { a.setAttribute('aria-current', 'page'); a.scrollIntoView({ inline: 'nearest', block: 'nearest' }); }
      else a.removeAttribute('aria-current');
    });
    if (changed && window.scrollY > 200) window.scrollTo(0, document.querySelector('.tabs').offsetTop);
    if (!TABS.includes(current)) view.className = isSportsy(current) ? 'd-sports' : isWeather(current) ? 'd-weather' : isTradePage(current) ? 'd-trade' : isFilmPage(current) ? 'd-film' : isMarketsPage(current) ? 'd-markets' : '';
    severeBanner();
    if (!isWeather(current) && window.BDWeather) window.BDWeather.leave(); // stop the radar loop
    if (current.startsWith('read/')) showReader(current.slice(5));
    else if (isWeather(current)) showWeather();
    else if (isSportsPage(current)) showSports();
    else if (isTradePage(current)) { if (window.BDTrade) window.BDTrade.show(view, current.split('/')[1]); }
    else if (isFilmPage(current)) showFilm();
    else if (isMarketsPage(current)) showMarkets();
    else if (SCORES_RE.test(current)) showScores(current.split('/')[1]);
    else if (BOX_RE.test(current)) showBox(current);
    else if (current === 'briefing') showBriefing();
    else if (current === 'saved') showSaved();
    else if (current === 'settings') showSettings();
    else showFeed(current);
  }

  // ---------- collapsible sections ----------
  // Tap a section's header on any tab to roll it up or open it again. Which ones are rolled up
  // is kept on this phone (localStorage), keyed by tab and header name, so it survives reloads.
  const FOLD_KEY = 'bd-folded';
  const folded = new Set(store.get(FOLD_KEY, []));
  const FOLD_HEAD = ':scope > h2.label, :scope > h2.sd-hub-t, :scope > div.sc:first-child';
  function foldName(h) {
    const c = h.cloneNode(true);
    c.querySelectorAll('a.more').forEach((n) => n.remove());
    // "The board · NFL" and "This Week · Dec 21–25" fold as "The board" and "This Week".
    const name = c.textContent.split(' · ')[0].replace(/\s+/g, ' ').trim().toLowerCase();
    return `${(location.hash || '#front').slice(1).split('/')[0] || 'front'}:${name}`;
  }
  function applyFolds() {
    view.querySelectorAll('section, .openings').forEach((sec) => {
      const h = sec.querySelector(FOLD_HEAD);
      if (!h) return;
      if (!h.classList.contains('fold-head')) {
        h.classList.add('fold-head');
        h.setAttribute('role', 'button');
        h.tabIndex = 0;
      }
      const shut = folded.has(foldName(h));
      sec.classList.toggle('folded', shut);
      h.setAttribute('aria-expanded', String(!shut));
    });
  }
  function toggleFold(h) {
    const k = foldName(h);
    if (folded.has(k)) folded.delete(k); else folded.add(k);
    store.set(FOLD_KEY, [...folded]);
    applyFolds();
  }
  let foldQueued = false;
  new MutationObserver(() => {
    if (foldQueued) return;
    foldQueued = true;
    queueMicrotask(() => { foldQueued = false; applyFolds(); });
  }).observe(view, { childList: true, subtree: true });
  view.addEventListener('keydown', (e) => {
    const h = e.target.closest && e.target.closest('.fold-head');
    if (h && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggleFold(h); }
  });

  // ---------- events ----------
  document.addEventListener('click', (e) => {
    const fh = e.target.closest('.fold-head');
    if (fh && !e.target.closest('a, button, input, select, label')) { toggleFold(fh); return; }
    if (e.target.closest('[data-unfold]')) {
      folded.clear();
      store.set(FOLD_KEY, []);
      toast('Every section is open again');
      return;
    }
    const st = e.target.closest('[data-sb-step]');
    if (st) { e.preventDefault(); stepScores(st.dataset.sbStep); return; }
    const bs = e.target.closest('[data-bx-side]');
    if (bs) {
      boxSide = bs.dataset.bxSide;
      view.querySelectorAll('[data-bx-side]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.bxSide === boxSide)));
      view.querySelectorAll('.bx-side').forEach((el) => { el.hidden = el.dataset.side !== boxSide; });
      return;
    }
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
    if (e.target.closest('[data-trade-copy]')) { shareSalesNotes(); return; }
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
    const ts = e.target.closest('[data-text-size]');
    if (ts) { setTextSize(ts.dataset.textSize); showSettings(); return; }
    if (e.target.closest('[data-update]')) { forceUpdate(); return; }
    if (e.target.closest('[data-clear]')) {
      TABS.forEach((t) => localStorage.removeItem(`bd-feed-${t}`));
      if ('caches' in window) caches.delete('bd-api');
      toast('Stored stories cleared');
    }
  });

  // Swipe left/right to move between sections; pull down at the top to refresh.
  let sx = 0, sy = 0, st0 = 0, tracking = false, pulling = false, pullDist = 0;
  const ptr = document.getElementById('ptr');
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    // Rows that scroll sideways (tab bars, sub-tabs, charts) and form fields never change the section.
    tracking = !e.target.closest('.tabs, .subtabs, .strip, .wx-grid, .bx-scroll, .sb-leagues, .wxd-chart, .wxd-legend, .mins, .wxd-map, .wxm-presets, .wxm-time, .seg, .wxt-chips, input, select, textarea, [data-noswipe]');
    st0 = Date.now();
    pulling = window.scrollY <= 0 && !e.target.closest('.wxd-map');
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
      if (TABS.includes(current)) showFeed(current, { refresh: true }).then(done);
      else if (isWeather(current)) showWeather(true).then(done);
      else if (isSportsPage(current)) showSports(true).then(done);
      else if (isTradePage(current) && window.BDTrade) Promise.resolve(window.BDTrade.show(view, current.split('/')[1])).then(done);
      else if (isFilmPage(current)) showFilm(true).then(done);
      else if (isMarketsPage(current)) showMarkets(true).then(done);
      else { route(); done(); }
    } else ptr.style.height = '0';
    pulling = false;
    const here = isSportsy(current) ? 'sports' : isWeather(current) ? 'weather' : isTradePage(current) ? 'trade' : isFilmPage(current) ? 'film' : isMarketsPage(current) ? 'markets' : current;
    const order = ['front', 'weather', ...TABS.slice(1)]; // swipe order matches the tab bar
    // A deliberate swipe: long, mostly flat, and not a slow drag.
    if (tracking && Math.abs(dx) > 110 && Math.abs(dy) < 40 && Math.abs(dx) > Math.abs(dy) * 3 && Date.now() - st0 < 700 && order.includes(here)) {
      const i = order.indexOf(here) + (dx < 0 ? 1 : -1);
      if (i >= 0 && i < order.length) location.hash = order[i];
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
    else if (hiddenAt && Date.now() - hiddenAt > 30 * 1000 && isScores(current)) route();
  });

  if (store.get('bd-theme-v', 'system') !== 'system') applyTheme(store.get('bd-theme-v'));
  // Helpers shared with trade.js.
  // Game Day: the newest Sports Desk stories that name a team.
  async function teamNews(word, n = 5) {
    let d = store.get('bd-feed-sports', null);
    if (!d) {
      try { d = await (await fetch('/api/feed?tab=sports')).json(); store.set('bd-feed-sports', d); } catch { return ''; }
    }
    const re = new RegExp(`\\b${String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    const seen = new Set();
    const all = [d.lead, ...(d.secondary || []), ...(d.stories || []), ...(d.boxes || []).flatMap((b) => b.stories || [])]
      .filter((x) => x && !seen.has(x.id) && seen.add(x.id) && re.test(`${x.title} ${x.summary || ''}`))
      .sort((a, b) => (b.published_at || 0) - (a.published_at || 0));
    resetThumbs();
    return all.slice(0, n).map((x) => itemHtml(x, false)).join('');
  }

  window.BDApp = { esc, link, remember, actions, ago, post, toast, safeUrl, sportsSub, filmSub, marketsSub, itemHtml, resetThumbs, store, myTeams, teamNews, refreshTab: () => TABS.includes(current) && showFeed(current, { refresh: true }) };

  route();
  loadLive(); // for the severe weather banner on every tab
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

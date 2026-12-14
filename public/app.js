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
    try {
      const res = wasSaved
        ? await fetch(`/api/saved/${encodeURIComponent(id)}`, { method: 'DELETE' })
        : await fetch('/api/saved', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(s) });
      if (!res.ok) throw new Error(res.status);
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
      } catch { left.push(job); }
    }
    store.set('bd-sync', left);
  }

  async function share(id) {
    const s = stories.get(id) || saved[id];
    if (!s) return;
    if (navigator.share) {
      try { await navigator.share({ title: s.title, url: s.url }); } catch { /* cancelled */ }
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(s.url);
      toast('Link copied');
    }
  }

  // ---------- rendering ----------
  const ICON_SAVE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"/></svg>';
  const ICON_SHARE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4M5 12v8h14v-8"/></svg>';

  function remember(s) { if (s) stories.set(s.id, s); return s; }

  function reason(s) {
    if (s.reason) return s.reason;
    if (s.is_top) return 'A top story today.';
    return s.source ? `Latest from ${s.source}.` : '';
  }

  function actions(s) {
    return `<div class="actions">
      <button class="icon-btn small" data-save="${esc(s.id)}" aria-pressed="${!!saved[s.id]}" aria-label="Save for later">${ICON_SAVE}</button>
      <button class="icon-btn small" data-share="${esc(s.id)}" aria-label="Share">${ICON_SHARE}</button>
    </div>`;
  }

  function byline(s) {
    return `<span class="byline">${s.priority ? '<span class="pri">Priority</span> ' : ''}${s.source ? `<b>${esc(s.source)}</b> · ` : ''}${esc(ago(s.published_at))}</span>`;
  }

  function link(s, inner) {
    return `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener">${inner}</a>`;
  }

  function leadHtml(s, label) {
    if (!remember(s)) return '';
    return `<article class="lead">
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
      return `<article>
        ${showLabel ? `<div class="sc label">${esc(TAB_NAMES[s.tab] || '')}</div>` : ''}
        <h3>${link(s, esc(s.title))}</h3>
        <div class="meta">${byline(s)}${actions(s)}</div>
        <div class="why">${esc(reason(s))}</div>
      </article>`;
    }).join('')}</section>`;
  }

  function itemHtml(s, withSummary) {
    remember(s);
    return `<article class="item">
      <h3>${link(s, esc(s.title))}</h3>
      ${withSummary && s.summary ? `<p>${esc(s.summary)}</p>` : ''}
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
      ${b.fallback ? '<p class="note">The AI summary wasn’t available this morning, so here are the top headlines.</p>' : ''}
      ${(b.top || []).length ? `<section class="brief-sec"><h3 class="sc label">Top line</h3><ol class="brief-top">${items(b.top)}</ol></section>` : ''}
      ${(b.sections || []).filter((sec) => sec.items.length).map((sec) => `<section class="brief-sec">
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
      html += `<section class="section" aria-label="${esc(sec.title)}">
        <h2 class="sc label">${esc(sec.title)} <a class="more" href="#${esc(sec.tab)}">More →</a></h2>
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
  async function showFeed(tab, { refresh = false } = {}) {
    const cached = store.get(`bd-feed-${tab}`, null);
    if (cached && !refresh) paint(tab, cached);
    else if (!cached) view.innerHTML = skeleton();
    loading = true;
    try {
      const res = await fetch(`/api/feed?tab=${tab}`, { cache: refresh ? 'no-cache' : 'default' });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      store.set(`bd-feed-${tab}`, data);
      if (tab === 'front') await loadBriefing(refresh);
      if (current === tab) paint(tab, data);
    } catch {
      if (current === tab) {
        if (cached) { paint(tab, cached); toast('Offline: showing the last stories loaded'); }
        else view.innerHTML = '<div class="empty">Can\'t reach the newsroom right now. Pull down to try again.</div>';
      }
    } finally { loading = false; }
  }

  function paint(tab, data) {
    view.innerHTML = tab === 'front' ? renderFront(data) : renderTab(tab, data);
  }

  async function showSaved() {
    const paintSaved = () => {
      const list = Object.values(saved).sort((a, b) => (b.saved_at || 0) - (a.saved_at || 0));
      view.innerHTML = `<h2 class="page-title">Saved</h2>` + (list.length
        ? `<section class="section" aria-label="Saved stories">${list.map((s) => itemHtml(s, true)).join('')}</section>`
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
      ${standalone ? '' : `<div class="setting"><h3 class="sc">Add to Home Screen</h3>
        <p>In Safari, tap the Share button, then “Add to Home Screen”. Barnaba Daily then opens full screen like an app.</p></div>`}
      <div class="setting"><h3 class="sc">Refresh stored copies</h3>
        <p style="margin-bottom:10px">Clears the stories kept on this phone (your Saved list stays).</p>
        <button class="btn" data-clear>Clear stored stories</button></div>
      <div class="setting"><h3 class="sc">App version</h3>
        <p style="margin-bottom:10px">This phone has version <b>${esc(IS_DEV ? 'test copy' : APP_VERSION)}</b>. If a tab or a new feature isn't showing up, this reloads the newest version of the app.</p>
        <button class="btn" data-update>Get the latest version</button></div>
      <div class="setting"><h3 class="sc">Coming soon</h3>
        <p>Watchlists, muting outlets, “learn from my taps” and line-move alerts arrive in the next phases.</p></div>
      <div class="colophon"><div class="pf">Barnaba Daily</div></div>`;
  }

  function applyTheme(t) {
    store.set('bd-theme-v', t);
    try { localStorage.setItem('bd-theme', t); } catch { /* ignore */ }
    if (t === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
  }

  function route() {
    const name = (location.hash || '#front').slice(1);
    const next = TABS.includes(name) || ['saved', 'settings', 'briefing'].includes(name) ? name : 'front';
    const changed = next !== current;
    current = next;
    tabsNav.querySelectorAll('a').forEach((a) => {
      if (a.dataset.tab === current) { a.setAttribute('aria-current', 'page'); a.scrollIntoView({ inline: 'nearest', block: 'nearest' }); }
      else a.removeAttribute('aria-current');
    });
    if (changed && window.scrollY > 200) window.scrollTo(0, document.querySelector('.tabs').offsetTop);
    if (current === 'briefing') showBriefing();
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
    tracking = !e.target.closest('.tabs');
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

  window.addEventListener('hashchange', route);
  window.addEventListener('online', flushSync);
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
      if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k);
      TABS.forEach((t) => localStorage.removeItem(`bd-feed-${t}`));
    } finally {
      location.replace('/?v=' + Date.now() + '#front');
    }
  }
})();

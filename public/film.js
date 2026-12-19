// Barnaba Daily: Film → Box Office, Release Calendar and Awards. Plain JavaScript, no build step.
// The data comes from /api/film, built twice a day by ingest/film.py: the weekend chart from Box Office Mojo, the
// release calendar and streaming lists from TMDB, and the awards dates from the Awards Watch calendar.
// Starred films live on this phone (localStorage), with the date they had when starred, so a date change shows.
(() => {
  'use strict';

  const A = () => window.BDApp;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safe = (u) => (/^https:\/\//.test(u || '') ? u : '#');
  const STARS = 'bd-film-stars';
  let data = null, loadedAt = 0, service = null;

  async function load(force) {
    if (data && !force && Date.now() - loadedAt < 10 * 60 * 1000) return data;
    try {
      const r = await fetch('/api/film', { cache: force ? 'no-cache' : 'default' });
      if (!r.ok) throw new Error(r.status);
      data = await r.json();
      loadedAt = Date.now();
      localStorage.setItem('bd-film', JSON.stringify(data));
    } catch {
      try { data = JSON.parse(localStorage.getItem('bd-film')); } catch { data = null; }
      if (data) A().toast('Offline: showing the last film data loaded');
    }
    return data || {};
  }

  // ---------------------------------------------------------------- helpers
  const parseDay = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
  const dayName = (s, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => parseDay(s).toLocaleDateString('en-US', opts);
  const todayStr = () => new Date().toLocaleDateString('en-CA');
  const daysUntil = (s) => Math.round((parseDay(s) - parseDay(todayStr())) / 864e5);
  const usd = (n) => {
    if (n === null || n === undefined) return '–';
    if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`;
    if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
    return `$${n}`;
  };
  const updated = (d) => (d && d.updated ? `<p class="stamp">Updated ${esc(A().ago(d.updated))}</p>` : '');
  const sub = (on) => A().filmSub(on);

  function stars() { try { return JSON.parse(localStorage.getItem(STARS)) || {}; } catch { return {}; } }
  function setStars(s) { localStorage.setItem(STARS, JSON.stringify(s)); }

  // ======================================================================== Box Office
  function boxOfficeHtml(d) {
    const b = d.box_office;
    if (!b || !(b.rows || []).length) {
      return `${sub('boxoffice')}<div class="empty">The weekend chart shows up after the film robot's first run (about 6 AM and 5 PM).</div>`;
    }
    const top = b.rows[0];
    const max = Math.max(...b.rows.map((r) => r.gross || 0)) || 1;
    const rows = b.rows.map((r) => {
      const ch = r.change && r.change !== '-' ? r.change : '';
      const down = /^-/.test(ch);
      return `<li class="bo-row">
        <span class="bo-rank">${esc(r.rank)}</span>
        <div class="bo-main">
          <a class="bo-title" href="${esc(safe(r.url))}" target="_blank" rel="noopener">${esc(r.title)}</a>
          <div class="bo-bar"><i style="width:${Math.max(3, Math.round(((r.gross || 0) / max) * 100))}%"></i></div>
          <div class="bo-meta">${r.new ? '<span class="pri">New</span> ' : ''}${r.weeks ? `Week ${esc(r.weeks)} · ` : ''}Total ${esc(usd(r.total))}${r.theaters ? ` · ${esc(r.theaters.toLocaleString())} theaters` : ''}${r.distributor ? ` · ${esc(r.distributor)}` : ''}</div>
        </div>
        <div class="bo-num"><b>${esc(usd(r.gross))}</b>${ch ? `<small class="${down ? 'down' : 'up'}">${esc(ch)}</small>` : '<small>new</small>'}</div>
      </li>`;
    }).join('');
    const total = b.rows.reduce((t, r) => t + (r.gross || 0), 0);
    return `${sub('boxoffice')}
      <section class="section bo">
        <div class="sc label">Weekend Box Office</div>
        <h2 class="bo-head">${esc(top.title)} ${top.new ? 'opens' : 'leads'} with ${esc(usd(top.gross))}</h2>
        <p class="bo-dates">${esc(b.dates || b.weekend || '')}${b.estimated ? ' · studio estimates, actuals Monday' : ''} · top 10 took in ${esc(usd(total))}</p>
        ${b.line ? `<p class="bo-line">${esc(b.line)}</p>` : ''}
        <ol class="bo-list">${rows}</ol>
        <p class="bo-src">Figures from <a href="${esc(safe(b.url))}" target="_blank" rel="noopener">Box Office Mojo →</a></p>
      </section>
      ${storiesHtml(['box office'], 'Box Office News')}
      ${updated(d)}`;
  }

  // Film Desk stories with these tags, from the copy of the Film feed already on the phone.
  function storiesHtml(tags, title, n = 6) {
    const d = A().store.get('bd-feed-film', null);
    if (!d) return '';
    const seen = new Set();
    const all = [d.lead, ...(d.secondary || []), ...(d.stories || []), ...(d.boxes || []).flatMap((b) => b.stories || [])]
      .filter((s) => s && !seen.has(s.id) && seen.add(s.id) && tags.some((t) => (s.tags || '').split(',').includes(t)))
      .sort((a, b) => b.published_at - a.published_at).slice(0, n);
    if (!all.length) return '';
    A().resetThumbs();
    return `<section class="section"><h2 class="sc label">${esc(title)}</h2>${all.map((s) => A().itemHtml(s, false)).join('')}</section>`;
  }

  // ======================================================================== Release Calendar
  function filmCard(f, { showDate = true } = {}) {
    const st = stars();
    const on = !!st[f.id];
    return `<article class="fc">
      <a class="fc-poster" href="${esc(safe(f.url))}" target="_blank" rel="noopener">${f.poster ? `<img src="${esc(safe(f.poster))}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span>${esc(f.title)}</span></a>
      <div class="fc-body">
        <h3><a href="${esc(safe(f.url))}" target="_blank" rel="noopener">${esc(f.title)}</a></h3>
        ${showDate && f.date ? `<div class="fc-date">${esc(dayName(f.date))}${daysUntil(f.date) > 0 ? ` · in ${daysUntil(f.date)} day${daysUntil(f.date) === 1 ? '' : 's'}` : ''}</div>` : ''}
        ${f.overview ? `<p>${esc(f.overview.length > 150 ? `${f.overview.slice(0, 147)}…` : f.overview)}</p>` : ''}
        <div class="fc-actions">
          <button type="button" class="btn small${on ? ' on' : ''}" data-film-star="${esc(f.id)}" aria-pressed="${on}">${on ? '★ Starred' : '☆ Star'}</button>
          <a class="btn small" href="https://www.youtube.com/results?search_query=${encodeURIComponent(`${f.title} official trailer`)}" target="_blank" rel="noopener">▶ Trailer</a>
        </div>
      </div>
    </article>`;
  }

  function starredHtml(c) {
    const st = stars();
    const ids = Object.keys(st);
    if (!ids.length) return '';
    const byId = {};
    for (const f of [...(c.this_week || []), ...(c.coming || [])]) byId[f.id] = f;
    const items = ids.map((id) => ({ was: st[id], now: byId[id] })).sort((a, b) => String((a.now || a.was).date).localeCompare(String((b.now || b.was).date)));
    return `<section class="section film-stars"><h2 class="sc label">Your Starred Films</h2>
      ${items.map(({ was, now }) => {
        const f = now || was;
        const moved = now && was.date && now.date && now.date !== was.date;
        const gone = !now && was.date && was.date >= todayStr();
        const past = !now && (!was.date || was.date < todayStr());
        return `<div class="fs-row${moved ? ' moved' : ''}">
          <div><b>${esc(f.title)}</b>
            <div class="fs-when">${moved ? `<span class="pri">Date changed</span> ${esc(dayName(was.date))} → <b>${esc(dayName(now.date))}</b>`
              : past ? `Opened ${was.date ? esc(dayName(was.date)) : ''}` : gone ? `${esc(dayName(was.date))} · no longer on the calendar, so it may have moved`
              : `${esc(dayName(f.date))}${daysUntil(f.date) > 0 ? ` · in ${daysUntil(f.date)} days` : ''}`}</div></div>
          <div class="fs-btns">${moved ? `<button type="button" class="btn small" data-film-ok="${esc(f.id)}">Got it</button>` : ''}
            <button type="button" class="btn small" data-film-star="${esc(f.id)}" aria-label="Remove star">✕</button></div>
        </div>`;
      }).join('')}</section>`;
  }

  function calendarHtml(d) {
    const c = d.calendar;
    if (!c) {
      return `${sub('calendar')}<div class="empty">The release calendar is waiting for its movie database key (TMDB). Once it's added, the next run
        fills this page in.</div>${storiesHtml(['release dates'], 'Release Date News')}`;
    }
    // Coming soon, grouped by month.
    const months = [];
    for (const f of c.coming || []) {
      const m = dayName(f.date, { month: 'long', year: 'numeric' });
      if (!months.length || months[months.length - 1][0] !== m) months.push([m, []]);
      months[months.length - 1][1].push(f);
    }
    const svc = (c.streaming || []).filter((s) => s.films.length);
    if (!service || !svc.some((s) => s.key === service)) service = svc.length ? svc[0].key : null;
    const cur = svc.find((s) => s.key === service);
    return `${sub('calendar')}
      ${starredHtml(c)}
      <section class="section"><h2 class="sc label">In Theaters This Week</h2>
        ${(c.this_week || []).length ? `<div class="fc-row" data-noswipe>${c.this_week.map((f) => filmCard(f)).join('')}</div>` : '<p class="muted">No wide openings this week.</p>'}</section>
      <section class="section"><h2 class="sc label">Coming Soon</h2>
        ${months.map(([m, list]) => `<h3 class="fc-month">${esc(m)}</h3>${list.map((f) => filmCard(f)).join('')}`).join('') || '<p class="muted">Nothing dated yet.</p>'}</section>
      <section class="section"><h2 class="sc label">New on Streaming</h2>
        <nav class="seg film-svc" data-noswipe>${svc.map((s) => `<button type="button" data-film-svc="${esc(s.key)}" aria-pressed="${s.key === service}">${esc(s.name)}</button>`).join('')}</nav>
        ${cur ? cur.films.map((f) => filmCard(f, { showDate: false })).join('') : '<p class="muted">No streaming lists yet.</p>'}</section>
      ${storiesHtml(['release dates'], 'Release Date News', 4)}
      <p class="tmdb-note">Movie details and posters from <a href="https://www.themoviedb.org/" target="_blank" rel="noopener">TMDB</a>.
        This app uses the TMDB API but is not endorsed or certified by TMDB.</p>
      ${updated(d)}`;
  }

  // ======================================================================== Awards
  function awardsHtml(d) {
    const a = d.awards || {};
    const events = a.events || [];
    const today = todayStr();
    const next = events.find((e) => e.date >= today);
    const months = [];
    for (const e of events) {
      if (daysUntil(e.date) < -21) continue; // the last three weeks stay, dimmed, for context
      const m = dayName(e.date, { month: 'long', year: 'numeric' });
      if (!months.length || months[months.length - 1][0] !== m) months.push([m, []]);
      months[months.length - 1][1].push(e);
    }
    const oscars = events.find((e) => /academy awards|oscars?\b(?! (nomination|shortlist))/i.test(e.name) && !/nomination|shortlist|voting/i.test(e.name));
    const fr = a.frontrunners || [];
    const n = next ? daysUntil(next.date) : null;
    return `${sub('awards')}
      ${next ? `<section class="section aw-next">
        <div class="sc label">Next Up</div>
        <h2>${esc(next.name)}</h2>
        <p class="aw-when">${esc(dayName(next.date, { weekday: 'long', month: 'long', day: 'numeric' }))} · ${n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`}</p>
        ${oscars && oscars !== next ? `<p class="aw-oscars">The Oscars: ${esc(dayName(oscars.date, { month: 'long', day: 'numeric' }))}, ${esc(daysUntil(oscars.date))} days away</p>` : ''}
      </section>` : ''}
      <section class="section"><h2 class="sc label">The Front-Runners</h2>
        ${a.buzz ? `<p class="bo-line">${esc(a.buzz)}</p>` : ''}
        ${fr.length ? `<div class="aw-grid">${fr.map((c) => `<div class="aw-cat"><div class="sc">${esc(c.category)}</div><ol>${c.picks.map((p) => `<li>
            <b>${esc(p.name)}</b>${p.why ? `<span>${esc(p.why)}</span>` : ''}
            ${p.story ? `<a class="aw-src" href="${esc(safe(p.story.url))}" target="_blank" rel="noopener" data-open="${esc(p.story.id)}">${esc(p.story.source || 'Source')} →</a>` : ''}
          </li>`).join('')}</ol></div>`).join('')}</div>
          <p class="why">Picked by the AI from the awards stories in your Film feed, with a link to the story behind each one.</p>`
          : '<p class="muted">Front-runners show up once there are enough awards stories in the feed to go on.</p>'}
      </section>
      <section class="section"><h2 class="sc label">Season Calendar</h2>
        ${months.map(([m, list]) => `<h3 class="fc-month">${esc(m)}</h3><ul class="aw-cal">${list.map((e) => `<li class="${e.date < today ? 'past' : e === next ? 'next' : ''}">
          <span class="aw-d">${esc(dayName(e.date, { weekday: 'short', day: 'numeric' }))}</span><span>${esc(e.name)}</span></li>`).join('')}</ul>`).join('')}
        ${a.source ? `<p class="bo-src">Dates from the <a href="${esc(safe(a.source))}" target="_blank" rel="noopener">Awards Watch calendar →</a></p>` : ''}
      </section>
      ${storiesHtml(['awards season'], 'Awards Season News', 8)}
      ${updated(d)}`;
  }

  // ======================================================================== routing
  let view = null, page = null;
  async function show(v, which, force) {
    view = v; page = which;
    if (!data) view.innerHTML = `${sub(which)}<p class="muted">Loading…</p>`;
    else paint();
    // The awards and box office pages borrow stories from the Film feed; fetch it once if this phone has none.
    if (!A().store.get('bd-feed-film', null)) {
      fetch('/api/feed?tab=film').then((r) => r.json()).then((f) => { A().store.set('bd-feed-film', f); if (view && location.hash.startsWith('#film/')) paint(); }).catch(() => {});
    }
    await load(force);
    if (location.hash === `#film/${which}`) paint();
  }
  function paint() {
    const d = data || {};
    view.innerHTML = page === 'boxoffice' ? boxOfficeHtml(d) : page === 'calendar' ? calendarHtml(d) : awardsHtml(d);
  }

  document.addEventListener('click', (e) => {
    if (!location.hash.startsWith('#film/')) return;
    const sv = e.target.closest('[data-film-svc]');
    if (sv) { service = sv.dataset.filmSvc; paint(); return; }
    const st = e.target.closest('[data-film-star]');
    if (st) {
      const id = st.dataset.filmStar;
      const s = stars();
      if (s[id]) { delete s[id]; A().toast('Star removed'); }
      else {
        const c = (data && data.calendar) || {};
        const f = [...(c.this_week || []), ...(c.coming || []), ...(c.streaming || []).flatMap((x) => x.films)].find((x) => String(x.id) === id);
        if (f) { s[id] = { id: f.id, title: f.title, date: f.date, poster: f.poster, url: f.url }; A().toast('Starred. A date change will show at the top.'); }
      }
      setStars(s);
      const y = window.scrollY; paint(); window.scrollTo(0, y);
      return;
    }
    const ok = e.target.closest('[data-film-ok]');
    if (ok) {
      const s = stars();
      const c = (data && data.calendar) || {};
      const f = [...(c.this_week || []), ...(c.coming || [])].find((x) => String(x.id) === ok.dataset.filmOk);
      if (s[ok.dataset.filmOk] && f) s[ok.dataset.filmOk].date = f.date;
      setStars(s); paint();
    }
  });

  window.BDFilm = { show };
})();

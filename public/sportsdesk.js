// Barnaba Daily: Sports Desk → Game Day, Betting and Weather. Plain JavaScript, no build step.
// Game Day: the next game for every NFL and MLB team on the watchlists (Ravens, Orioles), from ESPN's team schedule
// and game preview (line, matchup predictor, injuries, leaders, standings), plus the stadium forecast.
// Betting: this week's board for each league (NFL, college football, NBA, college basketball, NHL, MLB) (open and current lines, the move, moneyline odds, power ratings) and
// records against the spread and over/under for every team, worked out twice a day by ingest/trends.py, betting
// splits (share of bets and money on each side) read hourly by ingest/splits.py, and the
// payout, parlay and odds-converter tools in betcalc.js.
// Weather: the stadium and golf forecasts in wxsports.js (it began on the Weather tab).
(() => {
  'use strict';

  const A = () => window.BDApp;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const getJson = (u) => fetch(u).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));
  const LEAGUES = [['nfl', 'NFL'], ['ncaaf', 'NCAA FB'], ['nba', 'NBA'], ['ncaab', 'NCAA BB'], ['nhl', 'NHL'], ['mlb', 'MLB']];
  // Baseball and hockey are bet on the moneyline: the favorite is the side with the shorter odds, and the run line or
  // puck line is always 1.5, so there's no point spread to track. Records against the spread are left out for them.
  const ML_LEAGUES = ['mlb', 'nhl'];
  const mlLeague = (lg) => ML_LEAGUES.includes(lg);
  const SPREAD_NAME = { mlb: 'Run line', nhl: 'Puck line' };
  const UNIT = { mlb: 'runs', nhl: 'goals' };
  // What to say when a league's board is empty. Hockey also has short breaks (Christmas, the All-Star week) mid-season.
  const offSeason = (lg) => (lg === 'mlb' ? 'No games on the board. Opening Day is in late March.'
    : lg === 'nhl' ? ([6, 7, 8].includes(new Date().getMonth()) ? 'No games on the board. The NHL season starts in October.' : 'No NHL games today or tomorrow.') : '');
  const LG_NAME = Object.fromEntries(LEAGUES);
  const PI_NAME = { fpi: 'FPI', bpi: 'BPI' };
  const BIG = { spread: 1.5, total: 2 }; // the same line moves the push alerts use

  // ======================================================================== small helpers
  const utc = (s) => new Date(/Z$|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  const etWhen = (s, timeValid) => {
    const d = utc(s);
    if (timeValid === false) return `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' })} · time to be set`;
    const day = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' });
    const t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).replace(':00', '');
    return `${day} · ${t} ET`;
  };
  const etYmd = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
  const until = (s) => {
    const days = Math.round((Date.parse(utc(s)) - Date.now()) / 864e5);
    const h = (Date.parse(utc(s)) - Date.now()) / 36e5;
    return h < 0 ? '' : h < 20 ? 'today' : days <= 1 ? 'tomorrow' : `in ${days} days`;
  };
  const num = (v) => {
    if (v === null || v === undefined || v === '') return null;
    if (/^(pk|even)$/i.test(String(v))) return 0;
    const n = parseFloat(String(v).replace(/^[ou]/i, ''));
    return Number.isFinite(n) ? n : null;
  };
  const sign = (n) => (n === 0 ? 'PK' : `${n > 0 ? '+' : '−'}${Math.abs(n)}`);
  const odds = (n) => (n === null ? '' : `${n > 0 ? '+' : '−'}${Math.abs(n)}`);
  const rec = (r) => (r ? `${r[0]}-${r[1]}${r[2] ? `-${r[2]}` : ''}` : '—');
  const pct = (r) => (r && r[0] + r[1] ? Math.round((100 * r[0]) / (r[0] + r[1])) : null);
  const implied = (ml) => (ml === null ? null : ml < 0 ? -ml / (-ml + 100) : 100 / (ml + 100));

  const memo = new Map(); // url → { at, p }
  function cached(url, minutes) {
    const m = memo.get(url);
    if (m && Date.now() - m.at < minutes * 60000) return m.p;
    const p = getJson(url);
    memo.set(url, { at: Date.now(), p });
    p.catch(() => memo.delete(url));
    return p;
  }
  const trendsFor = (lg) => cached(`/api/sports/trends?league=${lg}`, 10).catch(() => ({}));
  const splitsAll = () => cached('/api/sports/splits', 10).catch(() => ({}));

  // One game's line, from a scoreboard's odds[0] or a preview's pickcenter[0] (they share a shape).
  // Spreads are for the home side: −3 means the home team gives 3.
  function lineOf(o) {
    if (!o) return null;
    const ps = o.pointSpread || {}, tt = o.total || {}, ml = o.moneyline || {};
    const g = (x, k) => num(((x || {})[k] || {}).line);
    const m = (x, k) => num(((x || {})[k] || {}).odds);
    const L = {
      sp: g(ps.home, 'close') ?? num(o.spread), osp: g(ps.home, 'open'),
      t: g(tt.over, 'close') ?? num(o.overUnder), ot: g(tt.over, 'open'),
      hm: m(ml.home, 'close') ?? num((o.homeTeamOdds || {}).moneyLine), am: m(ml.away, 'close') ?? num((o.awayTeamOdds || {}).moneyLine),
      ohm: m(ml.home, 'open'), oam: m(ml.away, 'open'), book: ((o.provider || {}).name || '').replace('Draft Kings', 'DraftKings'),
    };
    return L.sp === null && L.t === null && L.hm === null ? null : L;
  }
  // The moneyline odds as win chances, with the bookmaker's cut taken out.
  function chances(L) {
    const h = implied(L.hm), a = implied(L.am);
    if (h === null || a === null) return null;
    return { h: Math.round((100 * h) / (h + a)), a: Math.round((100 * a) / (h + a)) };
  }

  function lineRows(L, home, away, lg) {
    const rows = [];
    if (L.sp !== null && lg === 'nhl') {
      // The puck line is always 1.5 goals, so only who's giving it matters. ESPN's favorite is the side at −1.5.
      const fav = L.sp < 0 ? home : L.sp > 0 ? away : null;
      if (fav) rows.push(['Puck line', `<b>${esc(fav)} −${Math.abs(L.sp)}</b>`]);
    } else if (L.sp !== null && !mlLeague(lg)) {
      const fav = L.sp < 0 ? home : L.sp > 0 ? away : null;
      const now = fav ? `${esc(fav)} ${sign(-Math.abs(L.sp))}` : 'Pick ’em';
      let open = '';
      if (L.osp !== null && L.osp !== L.sp) {
        const of = L.osp < 0 ? home : L.osp > 0 ? away : null;
        const mv = Math.abs(L.sp - L.osp);
        open = ` <span class="muted">· opened ${of ? `${esc(of)} ${sign(-Math.abs(L.osp))}` : 'pick ’em'}</span>${mv >= BIG.spread ? ` <span class="sd-move">Moved ${mv}</span>` : ''}`;
      }
      rows.push(['Spread', `<b>${now}</b>${open}`]);
    }
    if (L.t !== null) {
      let open = '';
      if (L.ot !== null && L.ot !== L.t) {
        const mv = L.t - L.ot;
        open = ` <span class="muted">· opened ${L.ot}</span>${Math.abs(mv) >= BIG.total ? ` <span class="sd-move">${mv > 0 ? 'Up' : 'Down'} ${Math.abs(mv)}</span>` : ''}`;
      }
      rows.push(['Total', `<b>${L.t}</b>${open}`]);
    }
    if (L.hm !== null && L.am !== null) {
      const c = chances(L);
      const opened = L.ohm !== null && L.ohm !== L.hm ? ` <span class="muted">· opened ${esc(away)} ${odds(L.oam)} / ${esc(home)} ${odds(L.ohm)}</span>` : '';
      rows.push(['Moneyline', `${esc(away)} ${odds(L.am)} · ${esc(home)} ${odds(L.hm)}${opened}`]);
      if (c) rows.push(['Odds say', `${esc(away)} ${c.a}% · ${esc(home)} ${c.h}% to win`]);
    }
    return rows;
  }
  const factTable = (rows) => (rows.length ? `<table class="wxd-table cond sd-facts"><tbody>${rows.map(([a, b]) => `<tr><th scope="row">${a}</th><td>${b}</td></tr>`).join('')}</tbody></table>` : '');

  // What the power ratings say compared with the line. pi values are points better than an average team.
  function powerView(T, L, hId, aId, home, away, neutral) {
    if (!T || !T.pi || !T.teams || L.sp === null) return '';
    const h = T.teams[hId], a = T.teams[aId];
    if (!h || !a || h.pi === undefined || a.pi === undefined) return '';
    const proj = h.pi - a.pi + (neutral ? 0 : T.hfa || 0);
    const who = proj >= 0 ? home : away;
    const edge = proj + L.sp; // how much better the ratings think the home side is than the line does
    const name = PI_NAME[T.pi] || 'Power rating';
    let lean = 'About the same as the line.';
    if (Math.abs(edge) >= 1.5) lean = `Leans <b>${esc(edge > 0 ? home : away)}</b>: ${Math.abs(edge).toFixed(1)} points better than the line has them.`;
    return `Makes it <b>${esc(who)} by ${Math.abs(proj).toFixed(1)}</b>. ${lean}`;
  }

  // A team's betting record, in a sentence or two, for the role it plays in this game.
  // Moneyline sports (baseball, hockey) get won-lost records instead of records against the spread.
  function teamTrend(T, id, abbr, side, favored, ml) {
    const t = T && T.teams && T.teams[id];
    if (!t || !(ml ? t.su : t.ats)) return '';
    const bits = [ml ? `${rec(t.su)}` : `${rec(t.ats)} ATS`];
    const split = ml ? (side === 'home' ? ['at home', t.hsu] : ['on the road', t.asu]) : side === 'home' ? ['at home', t.hats] : ['on the road', t.aats];
    if (split[1] && split[1][0] + split[1][1]) bits.push(`${rec(split[1])} ${split[0]}`);
    if (favored !== null) {
      const r = ml ? (favored ? t.fsu : t.dsu) : favored ? t.fats : t.dats;
      if (r && r[0] + r[1]) bits.push(`${rec(r)} as ${favored ? 'favorite' : 'underdog'}`);
    }
    if (t.ou && t.ou[0] + t.ou[1]) bits.push(`O/U ${rec(t.ou)}`);
    const st = streakWords(ml ? '' : t.ats_streak, t.ou_streak);
    return `<li><b>${esc(abbr)}</b> ${bits.map((b) => `<span>${b}</span>`).join(' · ')}${st ? ` · <span class="muted">${st}</span>` : ''}</li>`;
  }
  function streakWords(ats, ou) {
    const out = [];
    const n = (s) => Number(String(s || '').slice(1)) || 0;
    if (n(ats) >= 3) out.push(`${ats[0] === 'W' ? 'covered' : 'failed to cover'} ${n(ats)} straight`);
    if (n(ou) >= 3) out.push(`${n(ou)} straight ${ou[0] === 'O' ? 'overs' : 'unders'}`);
    return out.join(', ');
  }

  // ======================================================================== the board (Betting)
  function boardQueries(lg) {
    const m = new Date().getMonth();
    const today = etYmd(Date.now());
    if (lg === 'nfl') return ['league=nfl'];
    if (lg === 'ncaaf') return [`league=ncaaf&groups=80&limit=300${m === 11 || m === 0 ? '&seasontype=3' : ''}`];
    if (lg === 'ncaab') return [`league=ncaab&groups=50&limit=300&dates=${today}`];
    return [`league=${lg}&limit=300&dates=${today}`, `league=${lg}&limit=300&dates=${etYmd(Date.now() + 864e5)}`];
  }
  async function board(lg) {
    const all = (await Promise.all(boardQueries(lg).map((q) => cached(`/api/sports/scoreboard?${q}`, 2).catch(() => ({}))))).flatMap((d) => d.events || []);
    const seen = new Set();
    return all.filter((e) => !seen.has(e.id) && seen.add(e.id)).map((e) => {
      const c = (e.competitions || [])[0] || {};
      const side = (k) => (c.competitors || []).find((x) => x.homeAway === k) || {};
      const h = side('home'), a = side('away');
      const st = (c.status || e.status || {}).type || {};
      return {
        id: e.id, date: e.date, state: st.state, detail: st.shortDetail || '', neutral: !!c.neutralSite,
        h: { id: (h.team || {}).id, abbr: (h.team || {}).abbreviation || '?', name: (h.team || {}).displayName || '', score: h.score, rank: ((h.curatedRank || {}).current) },
        a: { id: (a.team || {}).id, abbr: (a.team || {}).abbreviation || '?', name: (a.team || {}).displayName || '', score: a.score, rank: ((a.curatedRank || {}).current) },
        tv: ((c.broadcasts || [])[0] || {}).names ? c.broadcasts[0].names.join(', ') : (((c.broadcasts || [])[0] || {}).media || {}).shortName || '',
        note: ((c.notes || [])[0] || {}).headline || '', L: lineOf((c.odds || [])[0]),
      };
    });
  }
  const rk = (t) => (t.rank && t.rank <= 25 ? `<span class="muted">${t.rank}</span> ` : '');

  function boardCard(g, lg, T, mine) {
    const ml = mlLeague(lg);
    const when = g.state === 'in' ? `<b>Live</b> · ${esc(g.detail)} · ${esc(g.a.abbr)} ${esc(g.a.score)}, ${esc(g.h.abbr)} ${esc(g.h.score)}`
      : g.state === 'post' ? `Final · ${esc(g.a.abbr)} ${esc(g.a.score)}, ${esc(g.h.abbr)} ${esc(g.h.score)}` : esc(etWhen(g.date));
    const head = `<h3 class="wxs-t"><a href="#box/${lg}/${esc(g.id)}">${mine ? '★ ' : ''}${rk(g.a)}${esc(g.a.name)} ${g.neutral ? 'vs.' : 'at'} ${rk(g.h)}${esc(g.h.name)}</a></h3>
      <div class="wxs-meta">${when}${g.tv ? ` · ${esc(g.tv)}` : ''}${g.note ? `<br>${esc(g.note)}` : ''}</div>`;
    if (!g.L) return `<article class="sd-game">${head}<p class="muted">No line posted yet.</p></article>`;
    const rows = lineRows(g.L, g.h.abbr, g.a.abbr, lg);
    const pv = powerView(T, g.L, g.h.id, g.a.id, g.h.abbr, g.a.abbr, g.neutral);
    if (pv) rows.push([PI_NAME[T.pi], pv]);
    const favH = ml ? (g.L.hm !== null && g.L.am !== null ? g.L.hm < g.L.am : null) : g.L.sp === null || g.L.sp === 0 ? null : g.L.sp < 0;
    const tr = [teamTrend(T, g.a.id, g.a.abbr, 'away', favH === null ? null : !favH, ml), teamTrend(T, g.h.id, g.h.abbr, 'home', favH, ml)].join('');
    return `<article class="sd-game">${head}${factTable(rows)}${tr ? `<ul class="sd-trend">${tr}</ul>` : ''}</article>`;
  }

  // ======================================================================== betting splits
  // Share of bets and share of money on each side (ingest/splits.py). Shares are stored for the away side
  // (spread, moneyline) or the over (total). When one side's share of the money runs 10+ points ahead of its
  // share of the bets, fewer but bigger bets are on it: the usual sign of sharp money. Under half the bets but
  // over half the money is a true sharp-versus-public split.
  const SPLIT_GAP = 10, PUBLIC = 70;
  function splitRead(r, sides) {
    if (!r || r.bets == null || r.money == null) return null;
    const gap = r.money - r.bets;
    const i = gap >= 0 ? 0 : 1; // the side the money leans to
    const bets = i ? 100 - r.bets : r.bets, money = i ? 100 - r.money : r.money;
    const pub = r.bets >= PUBLIC ? 0 : r.bets <= 100 - PUBLIC ? 1 : null;
    return { side: sides[i], bets, money, gap: Math.abs(gap), sharp: Math.abs(gap) >= SPLIT_GAP, vs: Math.abs(gap) >= SPLIT_GAP && bets < 50 && money > 50,
      pub: pub === null ? null : sides[pub], pubBets: pub === null ? null : pub ? 100 - r.bets : r.bets };
  }
  function splitSides(g, k) {
    const r = g[k] || {};
    if (r.sides && r.sides.length === 2) return r.sides.map((x) => x.replace(/\(\s*[ou]?([+-]?[\d.]+)\s*\)/, '$1'));
    return k === 'tot' ? ['Over', 'Under'] : [g.aa || g.a, g.ha || g.h];
  }
  function splitBar(a, label) {
    return `<span class="sp-bar" role="img" aria-label="${label}: ${a}% and ${100 - a}%"><i style="width:${a}%"></i></span>`;
  }
  function splitRow(g, k, name) {
    const r = g[k];
    if (!r) return '';
    const sides = splitSides(g, k);
    const rd = k === 'ml' ? null : splitRead(r, sides);
    const tag = rd && rd.vs ? ' <span class="sd-move">Sharp vs. public</span>' : rd && rd.sharp ? ' <span class="sp-lean">Money lean</span>' : '';
    return `<div class="sp-row${rd && rd.sharp ? ' sp-hot' : ''}">
      <div class="sp-h"><b>${name}</b>${tag}</div>
      <div class="sp-sides"><span>${esc(sides[0])}</span><span>${esc(sides[1])}</span></div>
      <div class="sp-line"><span class="sp-k">Bets</span><span class="sp-n">${r.bets}%</span>${splitBar(r.bets, 'Bets')}<span class="sp-n">${100 - r.bets}%</span></div>
      <div class="sp-line"><span class="sp-k">Money</span><span class="sp-n">${r.money}%</span>${splitBar(r.money, 'Money')}<span class="sp-n">${100 - r.money}%</span></div>
      ${rd && rd.sharp ? `<p class="sp-why">${esc(rd.side)}: ${rd.bets}% of bets but ${rd.money}% of the money.</p>` : ''}
    </div>`;
  }
  function splitsCard(S, lg, mine) {
    const list = (((S || {}).leagues || {})[lg]) || null;
    const head = `<h2 class="sc label">Betting splits · ${esc(LG_NAME[lg])}</h2>`;
    if (!list) return `<section class="wxd-card" aria-label="Betting splits">${head}<p class="muted">The splits are read every hour from 9 AM to midnight. Check back after the next run.</p></section>`;
    const cut = Date.now() - 4 * 36e5;
    const games = list.filter((g) => !g.t || Date.parse(g.t) >= cut);
    if (!games.length) return `<section class="wxd-card" aria-label="Betting splits">${head}<p class="muted">${offSeason(lg) && !list.length ? offSeason(lg) : 'No upcoming games with splits right now.'}</p></section>`;
    const isMine = (g) => [g.a, g.h].some((n) => mine.some((m) => m.includes(String(n).toLowerCase())));
    const hot = (g) => ['sp', 'tot'].map((k) => splitRead(g[k], splitSides(g, k))).filter(Boolean);
    const score = (g) => (hot(g).some((r) => r.vs) ? 2 : hot(g).some((r) => r.sharp) ? 1 : 0);
    const vs = games.filter((g) => score(g) === 2);
    const order = [...games].sort((a, b) => isMine(b) - isMine(a) || score(b) - score(a) || String(a.t).localeCompare(String(b.t)));
    const show = order.slice(0, splitsAllShown ? 999 : 12);
    const card = (g) => {
      const pub = hot(g).find((r) => r.pub); // the spread first, then the total
      return `<details class="sp-game"${score(g) === 2 || isMine(g) ? ' open' : ''}><summary><span class="sp-t">${isMine(g) ? '★ ' : ''}${esc(g.a)} at ${esc(g.h)}</span>
        <span class="wxs-meta">${g.t ? esc(etWhen(g.t)) : ''}${score(g) === 2 ? ' · <span class="sd-move">Sharp vs. public</span>' : score(g) ? ' · <span class="sp-lean">Money lean</span>' : ''}${pub ? ` · Public on ${esc(pub.pub)} (${pub.pubBets}%)` : ''}</span></summary>
        ${splitRow(g, 'sp', SPREAD_NAME[lg] || 'Spread')}${splitRow(g, 'tot', 'Total')}${splitRow(g, 'ml', 'Moneyline')}
        <p class="wxd-src"><a href="${esc(g.url)}" target="_blank" rel="noopener">Full game splits ›</a></p></details>`;
    };
    const upd = S.updated ? ` Updated ${new Date(S.updated.replace(/Z$/, ':00Z')).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET.` : '';
    return `<section class="wxd-card" aria-label="Betting splits">${head}
      <p class="muted">Bets is the share of tickets on each side; Money is the share of dollars. When a side’s money runs ${SPLIT_GAP}+ points ahead of its bets, bigger bettors (often sharps) are on it. <b>Sharp vs. public</b> means that side has under half the bets but over half the money. Only the spread and total are flagged, since favorites draw bigger moneyline bets anyway.</p>
      ${vs.length ? `<p class="sd-note"><span class="sd-move">${vs.length} sharp vs. public</span> ${vs.slice(0, 6).map((g) => `${esc(g.aa || g.a)}–${esc(g.ha || g.h)}`).join(', ')}${vs.length > 6 ? '…' : ''}</p>` : ''}
      <div id="sps">${show.map(card).join('')}</div>
      ${games.length > show.length ? `<button type="button" class="btn" data-sp-all>Show all ${games.length} games</button>` : ''}
      <p class="wxd-src">Splits: ScoresAndOdds public consensus.${upd} Shares come from the books that report them, not every bet placed. For information, not betting advice.</p></section>`;
  }
  let splitsAllShown = false, lastS = null;

  // ======================================================================== league and team trends
  function bar(p) {
    if (p === null) return '';
    return `<span class="sd-bar" aria-hidden="true"><i style="width:${p}%"></i></span>`;
  }
  function leagueTrends(T, lg) {
    const t = T.trends;
    if (!t || !t.games) return '<p class="muted">The season hasn’t started, so there are no records yet.</p>';
    const row = (label, r) => `<tr><th scope="row">${label}</th><td><span class="sd-nw"><b>${pct(r) ?? '—'}%</b>${bar(pct(r))}</span><br><span class="muted">${rec(r)}</span></td></tr>`;
    const unit = UNIT[lg] || 'points';
    const rows = [];
    if (!mlLeague(lg)) rows.push(row('Home teams against the spread', t.hats), row('Favorites against the spread', t.fats));
    rows.push(row('Favorites winning outright', t.fsu), row('Home teams winning outright', t.hsu), row('Games going over the total', t.ou));
    if (t.rl) rows.push(row(`${SPREAD_NAME[lg] || 'Run line'} favorites (−1.5) covering`, t.rl));
    (t.buckets || []).forEach((b) => {
      const size = b.hi >= 99 ? `${b.lo}+` : b.lo === 0 ? `up to ${b.hi}` : `${b.lo}–${b.hi}`;
      if (b.rec[0] + b.rec[1]) rows.push(row(`Favorites of ${size} points against the spread`, b.rec));
    });
    const avg = t.avg_pts !== null && t.avg_line !== null
      ? `<p class="sd-note">Games average <b>${t.avg_pts}</b> ${unit}; the closing total averages <b>${t.avg_line}</b>.</p>` : '';
    return `<table class="wxd-table cond sd-lt"><tbody>${rows.join('')}</tbody></table>${avg}
      <p class="muted">${esc(t.games)} games, ${esc(T.window)}. A bar past the middle mark means more than half.</p>`;
  }

  const SORTS = [['ats', 'Best ATS'], ['ats_worst', 'Worst ATS'], ['over', 'Overs'], ['under', 'Unders'], ['cover', 'Cover margin'], ['pi', 'Power']];
  let sortBy = 'ats', showAll = false, filter = '';
  function teamList(T, lg) {
    const teams = Object.entries(T.teams || {}).map(([id, t]) => ({ id, ...t }));
    if (!teams.length) return '';
    const n = (r) => (r ? r[0] + r[1] : 0);
    const enough = (t, f) => n(t[f]) >= Math.min(T.min || 1, 3);
    const by = {
      ats: (a, b) => (pct(b.ats) ?? -1) - (pct(a.ats) ?? -1) || n(b.ats) - n(a.ats),
      ats_worst: (a, b) => (pct(a.ats) ?? 101) - (pct(b.ats) ?? 101) || n(b.ats) - n(a.ats),
      over: (a, b) => (pct(b.ou) ?? -1) - (pct(a.ou) ?? -1) || n(b.ou) - n(a.ou),
      under: (a, b) => (pct(a.ou) ?? 101) - (pct(b.ou) ?? 101) || n(b.ou) - n(a.ou),
      cover: (a, b) => (b.cov ?? -99) - (a.cov ?? -99),
      pi: (a, b) => (b.pi ?? -99) - (a.pi ?? -99),
    }[sortBy];
    const q = filter.trim().toLowerCase();
    let list = teams.filter((t) => !q || `${t.n} ${t.a}`.toLowerCase().includes(q));
    const field = sortBy.startsWith('ats') ? 'ats' : sortBy === 'over' || sortBy === 'under' ? 'ou' : null;
    if (field && !q) list = list.filter((t) => enough(t, field));
    list.sort(by);
    const total = list.length;
    if (!showAll && !q) list = list.slice(0, 15);
    const sorts = SORTS.filter(([k]) => k !== 'pi' || T.pi).filter(([k]) => !mlLeague(lg) || !k.startsWith('ats') && k !== 'cover');
    const piName = PI_NAME[T.pi];
    const rows = list.map((t) => {
      const split = (label, r) => (r && r[0] + r[1] + (r[2] || 0) ? `<tr><th scope="row">${label}</th><td>${rec(r)}${pct(r) !== null ? ` <span class="muted">(${pct(r)}%)</span>` : ''}</td></tr>` : '');
      const last = (t.last || []).slice().reverse().map((x) => `<tr><td>${esc(String(x[0]).slice(5).replace('-', '/'))}</td><td>${esc(x[1])}</td><td>${x[2] > x[3] ? 'W' : x[2] < x[3] ? 'L' : 'T'} ${esc(x[2])}-${esc(x[3])}</td>
        <td>${x[4] === null ? '' : esc(sign(x[4]))} ${x[6] ? `<b class="sd-r sd-${x[6]}">${x[6] === 'W' ? 'Cover' : x[6] === 'L' ? 'Miss' : 'Push'}</b>` : ''}</td><td>${x[5] ?? ''} ${x[7] ? `<span class="muted">${x[7] === 'O' ? 'Over' : x[7] === 'U' ? 'Under' : 'Push'}</span>` : ''}</td></tr>`).join('');
      return `<details class="sd-team"><summary><span class="sd-tn">${esc(t.s || t.n)}</span>
          <span>${rec(t.su)}</span><span>${mlLeague(lg) ? '' : `${rec(t.ats)}`}</span><span>${rec(t.ou)}</span><span>${mlLeague(lg) ? (t.ppg ?? '') : t.cov === null || t.cov === undefined ? '' : sign(t.cov)}</span>${piName ? `<span>${t.pi ?? ''}</span>` : ''}</summary>
        <div class="sd-tbody"><table class="wxd-table cond"><tbody>
          ${mlLeague(lg) ? '' : split('Against the spread', t.ats) + split('At home', t.hats) + split('On the road', t.aats) + split('As favorite', t.fats) + split('As underdog', t.dats)}
          ${split('Straight up', t.su)}${split('Won as favorite', t.fsu)}${split('Won as underdog', t.dsu)}${split('Over/under', t.ou)}
          <tr><th scope="row">Scoring</th><td>${t.ppg ?? '—'} for, ${t.opp ?? '—'} against a game</td></tr>
          ${t.pi !== undefined ? `<tr><th scope="row">${piName}</th><td>${t.pi > 0 ? '+' : ''}${t.pi}${t.pir ? ` <span class="muted">(#${t.pir})</span>` : ''}</td></tr>` : ''}
          ${streakWords(mlLeague(lg) ? "" : t.ats_streak, t.ou_streak) ? `<tr><th scope="row">Streak</th><td>${esc(streakWords(mlLeague(lg) ? "" : t.ats_streak, t.ou_streak))}</td></tr>` : ''}
        </tbody></table>
        ${last ? `<table class="wxd-table sd-log"><thead><tr><th>Date</th><th>Opp.</th><th>Score</th><th>Line</th><th>Total</th></tr></thead><tbody>${last}</tbody></table>` : ''}</div></details>`;
    }).join('');
    return `<div class="seg sd-sort" role="tablist" aria-label="Sort teams">${sorts.map(([k, l]) => `<button type="button" role="tab" data-sd-sort="${k}" aria-selected="${sortBy === k}">${l}</button>`).join('')}</div>
      <input class="sd-find" type="search" placeholder="Find a team" value="${esc(filter)}" data-sd-find aria-label="Find a team">
      <div id="sdt-list"><div class="sd-teams"><div class="sd-th"><span class="sd-tn">Team</span><span>W-L</span><span>${mlLeague(lg) ? '' : 'ATS'}</span><span>O/U</span><span>${mlLeague(lg) ? (lg === 'nhl' ? 'Goals' : 'Runs') : 'Cover'}</span>${piName ? `<span>${piName}</span>` : ''}</div>${rows || '<p class="muted">No teams match.</p>'}</div>
      ${!showAll && !q && total > list.length ? `<button type="button" class="btn" data-sd-all>Show all ${total} teams</button>` : ''}</div>`;
  }

  async function betting(view, lg, force) {
    const sub = A().sportsSub('betting');
    const chips = `<nav class="sb-leagues" aria-label="Leagues">${LEAGUES.map(([k, n]) => `<a href="#sports/betting/${k}"${k === lg ? ' aria-current="page"' : ''}>${esc(n)}</a>`).join('')}</nav>`;
    if (force) memo.clear();
    if (!lastT || lastT.lg !== lg) { splitsAllShown = false; showAll = false; filter = ''; sortBy = mlLeague(lg) ? 'over' : 'ats'; }
    view.innerHTML = `${sub}${chips}<div id="sdb"><div class="skeleton"><div style="height:160px"></div><div style="height:300px"></div></div></div>`;
    view.querySelector('.sb-leagues [aria-current]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    const [T, games, mine, S] = await Promise.all([trendsFor(lg), board(lg).catch(() => null), A().myTeams(), splitsAll()]);
    const el = document.getElementById('sdb');
    if (!el || location.hash !== `#sports/betting/${lg}` && location.hash !== '#sports/betting') return;
    lastT = { lg, T };
    lastS = { S, lg, mine };
    const isMine = (g) => [g.h.name, g.a.name].some((n) => mine.includes(String(n).toLowerCase()));
    let boardHtml;
    if (!games) boardHtml = '<p class="muted">Couldn’t reach the scoreboard. Pull down to try again.</p>';
    else {
      const open = games.filter((g) => g.state !== 'post').sort((a, b) => isMine(b) - isMine(a) || (b.state === 'in') - (a.state === 'in') || Date.parse(a.date) - Date.parse(b.date));
      const withLine = open.filter((g) => g.L);
      const show = (lg === 'ncaab' || lg === 'ncaaf' ? withLine : open).slice(0, 40);
      const moved = withLine.filter((g) => (!mlLeague(lg) && g.L.osp !== null && g.L.sp !== null && Math.abs(g.L.sp - g.L.osp) >= BIG.spread) || (g.L.ot !== null && g.L.t !== null && Math.abs(g.L.t - g.L.ot) >= BIG.total));
      boardHtml = show.length
        ? `${moved.length ? `<p class="sd-note"><span class="sd-move">${moved.length} big move${moved.length > 1 ? 's' : ''}</span> since the open: ${moved.slice(0, 6).map((g) => `${esc(g.a.abbr)}–${esc(g.h.abbr)}`).join(', ')}${moved.length > 6 ? '…' : ''}</p>` : ''}
          ${show.map((g) => boardCard(g, lg, T, isMine(g))).join('')}${open.length > show.length ? `<p class="muted">${open.length - show.length} more games without a line or not shown.</p>` : ''}`
        : `<p class="muted">${offSeason(lg) || 'No games on the board right now.'}</p>`;
    }
    const updated = T.updated ? `Records updated ${new Date(T.updated.replace(/Z$/, ':00Z')).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET.` : '';
    el.innerHTML = `<section class="wxd-card" aria-label="The board"><h2 class="sc label">The board · ${esc(LG_NAME[lg])}</h2>${boardHtml}</section>
      ${splitsCard(S, lg, mine)}
      <section class="wxd-card" aria-label="League trends"><h2 class="sc label">League trends</h2>${T.trends ? leagueTrends(T, lg) : '<p class="muted">The records are worked out at about 4:20 AM and 12:20 PM. Check back after the next run.</p>'}</section>
      ${window.BDBetCalc ? window.BDBetCalc.html() : ''}
      ${T.teams && Object.keys(T.teams).length ? `<section class="wxd-card" aria-label="Team trends"><h2 class="sc label">Team trends</h2><p class="muted">${mlLeague(lg) ? 'Tap a team for its record as favorite and underdog, overs and unders, and its last games.' : 'Tap a team for home and road, favorite and underdog splits and its last games. ATS = against the spread; cover = average points past the spread.'}</p><div id="sdt">${teamList(T, lg)}</div></section>` : ''}
      <p class="wxd-src">Lines: ${esc((games || []).find((g) => g.L && g.L.book)?.L.book || 'DraftKings')} via ESPN.${T.window ? ` Records: every finished game against its closing line, ${esc(T.window)}.` : ''} ${updated}
      ${T.pi ? `${PI_NAME[T.pi]}: ESPN’s power rating, points better than an average team on a neutral field; ${T.hfa} points added for home field.` : ''} For information, not betting advice.</p>`;
  }
  let lastT = null;

  // ======================================================================== Game Day
  async function teamId(lg, name) {
    const key = `bd-teamids-${lg}`;
    let ids = null;
    try { ids = JSON.parse(localStorage.getItem(key)); } catch { /* none */ }
    if (!ids || Date.now() - ids.at > 30 * 864e5) {
      const d = await getJson(`/api/sports/teams?league=${lg}`);
      const list = ((((d.sports || [])[0] || {}).leagues || [])[0] || {}).teams || [];
      ids = { at: Date.now(), t: list.map((x) => x.team).map((t) => [t.id, [t.displayName, t.shortDisplayName, t.name, t.abbreviation, `${t.location} ${t.name}`].filter(Boolean).map((s) => s.toLowerCase())]) };
      try { localStorage.setItem(key, JSON.stringify(ids)); } catch { /* full */ }
    }
    const n = name.toLowerCase().trim();
    const hit = ids.t.find(([, names]) => names.includes(n)) || ids.t.find(([, names]) => names.some((x) => x.length > 3 && n.includes(x)));
    return hit ? hit[0] : null;
  }

  async function gameday(view, force) {
    if (force) memo.clear();
    view.innerHTML = `${A().sportsSub('gameday')}<div id="sdg"><div class="skeleton"><div style="height:220px"></div><div style="height:300px"></div></div></div>`;
    let lists = {};
    try { lists = (await cached('/api/watchlists', 30)).lists || {}; } catch { /* offline */ }
    const teams = [...(lists.nfl || []).map((n) => ['nfl', n]), ...(lists.mlb || []).map((n) => ['mlb', n])];
    const el = document.getElementById('sdg');
    if (!el) return;
    if (!teams.length) { el.innerHTML = '<p class="muted">Add an NFL or MLB team to your watchlists in Settings to see its game day here.</p>'; return; }
    el.innerHTML = teams.map(([lg, n], i) => `<section class="wxd-card sd-hub" id="sdg-${i}" aria-label="${esc(n)}"><h2 class="sd-hub-t">${esc(n)}</h2><p class="muted">Loading…</p></section>`).join('')
      + '<p class="wxd-src">Schedules, previews, injuries and lines: ESPN (lines from DraftKings). Records against the spread: Barnaba Daily, from closing lines. Forecast: Open-Meteo.</p>';
    await Promise.all(teams.map(([lg, n], i) => hub(lg, n, i).catch(() => {
      const box = document.getElementById(`sdg-${i}`);
      if (box) box.innerHTML = `<h2 class="sd-hub-t">${esc(n)}</h2><p class="muted">Couldn’t load this team right now. Pull down to try again.</p>`;
    })));
  }


  const stateOf = (e) => ((((e.competitions || [])[0] || {}).status || e.status || {}).type || {}).state;
  const scoreOf = (c) => (c && c.score && typeof c.score === 'object' ? c.score.displayValue : c && c.score) ?? '';
  const sides = (e, id) => {
    const cs = ((e.competitions || [])[0] || {}).competitors || [];
    const us = cs.find((c) => String(c.id || (c.team || {}).id) === String(id)) || cs[0] || {};
    const them = cs.find((c) => c !== us) || {};
    return { us, them, home: us.homeAway === 'home' };
  };
  const tvOf = (e) => [...new Set((((e.competitions || [])[0] || {}).broadcasts || []).map((b) => (b.media || {}).shortName || (b.names || []).join(', ')).filter(Boolean))].join(', ');

  function compare(T, lg, us, them, usHome, usFav) {
    const a = T.teams && T.teams[us.id], b = T.teams && T.teams[them.id];
    if (!a && !b) return '';
    const mlb = mlLeague(lg);
    const cell = (t, f) => (t ? f(t) : '—');
    const p = (r) => (r && r[0] + r[1] ? `${rec(r)} <span class="muted">${pct(r)}%</span>` : '—');
    const rows = [['Record', (t) => rec(t.su)]];
    if (!mlb) {
      rows.push(['Against the spread', (t) => p(t.ats)]);
      rows.push([`${usHome ? 'Home / road' : 'Road / home'} ATS`, (t) => p(t === a ? (usHome ? t.hats : t.aats) : (usHome ? t.aats : t.hats))]);
      if (usFav !== null) rows.push([`${usFav ? 'Favorite / underdog' : 'Underdog / favorite'} ATS`, (t) => p(t === a ? (usFav ? t.fats : t.dats) : (usFav ? t.dats : t.fats))]);
      rows.push(['Cover margin', (t) => (t.cov === null || t.cov === undefined ? '—' : sign(t.cov))]);
    } else rows.push([`${usFav ? 'Won as favorite / underdog' : 'Won as underdog / favorite'}`, (t) => p(t === a ? (usFav ? t.fsu : t.dsu) : (usFav ? t.dsu : t.fsu))]);
    rows.push(['Over/under', (t) => p(t.ou)], ['Scored / allowed', (t) => `${t.ppg ?? '—'} / ${t.opp ?? '—'}`]);
    if (T.pi) rows.push([PI_NAME[T.pi], (t) => (t.pi === undefined ? '—' : `${t.pi > 0 ? '+' : ''}${t.pi}${t.pir ? ` <span class="muted">#${t.pir}</span>` : ''}`)]);
    rows.push(['Streak', (t) => esc(streakWords(t.ats_streak, t.ou_streak)) || '—']);
    const ab = (c) => esc((c.team || {}).abbreviation || '');
    return `<table class="wxd-table cond sd-cmp"><thead><tr><th></th><th>${ab(us)}</th><th>${ab(them)}</th></tr></thead><tbody>
      ${rows.map(([l, f]) => `<tr><th scope="row">${l}</th><td>${cell(a, f)}</td><td>${cell(b, f)}</td></tr>`).join('')}</tbody></table>
      <p class="muted">${esc(T.window || '')}, against closing lines.</p>`;
  }

  function lastGames(T, id, abbr) {
    const t = T.teams && T.teams[id];
    if (!t || !(t.last || []).length) return '';
    const rows = t.last.slice(-5).reverse().map((x) => `<li>${esc(String(x[0]).slice(5).replace('-', '/'))} ${esc(x[1])}: <b>${x[2] > x[3] ? 'W' : x[2] < x[3] ? 'L' : 'T'}</b> ${esc(x[2])}-${esc(x[3])}
      ${x[6] ? `<span class="sd-r sd-${x[6]}">${x[6] === 'W' ? 'covered' : x[6] === 'L' ? 'missed' : 'push'}${x[4] !== null ? ` ${esc(sign(x[4]))}` : ''}</span>` : ''}${x[7] ? ` <span class="muted">${x[7] === 'O' ? 'over' : x[7] === 'U' ? 'under' : 'push'} ${x[5] ?? ''}</span>` : ''}</li>`).join('');
    return `<div class="sd-col"><h4>${esc(abbr)}</h4><ul class="sd-last">${rows}</ul></div>`;
  }

  function injuries(sum) {
    const teams = (sum && sum.injuries) || [];
    const ORDER = ['Out', 'Injured Reserve', 'Doubtful', 'Questionable', 'Day-To-Day', 'Suspension'];
    const cols = teams.map((t) => {
      const list = (t.injuries || []).filter((x) => x.status && x.status !== 'Active')
        .sort((a, b) => (ORDER.indexOf(a.status) + 99) % 99 - (ORDER.indexOf(b.status) + 99) % 99);
      if (!list.length) return `<div class="sd-col"><h4>${esc((t.team || {}).abbreviation)}</h4><p class="muted">No one listed.</p></div>`;
      return `<div class="sd-col"><h4>${esc((t.team || {}).abbreviation)}</h4><ul class="sd-inj">${list.slice(0, 12).map((x) => {
        const a = x.athlete || {}, d = x.details || {};
        return `<li><b>${esc(x.status)}</b> ${esc(a.shortName || a.displayName)} <span class="muted">${esc((a.position || {}).abbreviation || '')}${d.type ? ` · ${esc(d.type)}` : ''}</span></li>`;
      }).join('')}${list.length > 12 ? `<li class="muted">${list.length - 12} more</li>` : ''}</ul></div>`;
    }).join('');
    return cols ? `<h3 class="sd-h">Injuries</h3><div class="sd-two">${cols}</div>` : '';
  }

  function leaders(sum) {
    const teams = ((sum && sum.leaders) || []).filter((t) => (t.leaders || []).length);
    if (!teams.length) return '';
    return `<h3 class="sd-h">Season leaders</h3><div class="sd-two">${teams.map((t) => `<div class="sd-col"><h4>${esc((t.team || {}).abbreviation)}</h4><ul class="sd-lead">${t.leaders.slice(0, 3).map((c) => {
      const l = (c.leaders || [])[0];
      if (!l) return '';
      return `<li><span class="muted">${esc(c.displayName)}</span><br><b>${esc((l.athlete || {}).shortName || (l.athlete || {}).displayName || '')}</b> ${esc(l.displayValue || '')}</li>`;
    }).join('')}</ul></div>`).join('')}</div>`;
  }

  function standings(sum, id) {
    const g = (((sum && sum.standings) || {}).groups || []).find((x) => ((x.standings || {}).entries || []).some((e) => String(e.id) === String(id)));
    if (!g) return '';
    const stat = (e, ab) => ((e.stats || []).find((s) => s.abbreviation === ab) || {});
    const rows = g.standings.entries.map((e) => `<tr${String(e.id) === String(id) ? ' class="sd-us"' : ''}><th scope="row">${esc(e.team)}</th>
      <td>${esc(stat(e, 'Any').summary || `${stat(e, 'W').displayValue}-${stat(e, 'L').displayValue}`)}</td><td>${esc(stat(e, 'PCT').displayValue || '')}</td>
      <td>${esc(stat(e, 'PF').displayValue || stat(e, 'RS').displayValue || '')}</td><td>${esc(stat(e, 'PA').displayValue || stat(e, 'RA').displayValue || '')}</td></tr>`).join('');
    return `<h3 class="sd-h">${esc(g.header || 'Standings')}</h3><table class="wxd-table sd-stand"><thead><tr><th>Team</th><th>W-L</th><th>Pct</th><th>For</th><th>Agst</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  async function hub(lg, name, i) {
    const box = () => document.getElementById(`sdg-${i}`);
    const id = await teamId(lg, name);
    if (!box()) return;
    if (!id) { box().innerHTML = `<h2 class="sd-hub-t">${esc(name)}</h2><p class="muted">Couldn’t match this name to an ESPN team. Check the spelling in Settings → Watchlists.</p>`; return; }
    const [s, T] = await Promise.all([cached(`/api/sports/schedule?league=${lg}&team=${id}`, 10), trendsFor(lg)]);
    const team = s.team || {};
    const ev = (s.events || []).slice().sort((a, b) => Date.parse(utc(a.date)) - Date.parse(utc(b.date)));
    const live = ev.find((e) => stateOf(e) === 'in');
    const next = live || ev.find((e) => stateOf(e) === 'pre');
    const off = (s.season || {}).type === 4;
    const sub = off ? `Offseason · ${esc((s.season || {}).year || '')} record ${esc(team.recordSummary || '')}` : `${esc(team.recordSummary || '')}${team.standingSummary ? ` · ${esc(team.standingSummary)}` : ''}`;
    let html = `<h2 class="sd-hub-t">${esc(team.displayName || name)}</h2><div class="wxs-meta">${sub}</div>`;
    if (!next) {
      if (box()) box().innerHTML = `${html}<p class="muted">No games on the schedule yet.</p>`;
      return;
    }
    const { us, them, home } = sides(next, id);
    const c = (next.competitions || [])[0] || {};
    const v = c.venue || {}, addr = v.address || {};
    const themName = (them.team || {}).displayName || '?';
    const far = Date.parse(utc(next.date)) - Date.now() > 10 * 864e5;
    html += `<div class="sd-next"><div class="sc label">${live ? 'Live now' : off ? (c.type && c.type.abbreviation === 'STD' ? 'Opening day' : 'Next game') : 'Next game'}</div>
      <h3 class="sd-vs"><a href="#box/${lg}/${esc(next.id)}">${home ? 'vs.' : 'at'} ${esc(themName)}</a></h3>
      <div class="wxs-meta">${live ? `<b>${esc((us.team || {}).abbreviation)} ${esc(scoreOf(us))}, ${esc((them.team || {}).abbreviation)} ${esc(scoreOf(them))}</b> · ${esc((((c.status || {}).type) || {}).shortDetail || '')}` : `${esc(etWhen(next.date, c.timeValid))}${until(next.date) ? ` · ${until(next.date)}` : ''}`}
      ${tvOf(next) ? ` · ${esc(tvOf(next))}` : ''}<br>${esc(v.fullName || '')}${addr.city ? `, ${esc(addr.city)}${addr.state ? `, ${esc(addr.state)}` : ''}` : ''}</div></div>`;
    if (box()) box().innerHTML = `${html}<p class="muted">Loading the preview…</p>`;
    const sum = far ? null : await cached(`/api/sports/summary?league=${lg}&event=${next.id}`, 5).catch(() => null);
    const hc = sum ? ((((sum.header || {}).competitions || [])[0] || {}).competitors || []) : [];
    const hAb = ((hc.find((x) => x.homeAway === 'home') || (home ? us : them)).team || {}).abbreviation || '';
    const aAb = ((hc.find((x) => x.homeAway === 'away') || (home ? them : us)).team || {}).abbreviation || '';
    const L = sum ? lineOf((sum.pickcenter || [])[0]) : null;
    const parts = [];
    if (L) {
      const rows = lineRows(L, hAb, aAb, lg);
      const pred = sum.predictor;
      if (pred && pred.homeTeam && pred.awayTeam && pred.homeTeam.gameProjection) rows.push(['ESPN predictor', `${esc(aAb)} ${Math.round(+pred.awayTeam.gameProjection)}% · ${esc(hAb)} ${Math.round(+pred.homeTeam.gameProjection)}% to win`]);
      const pv = powerView(T, L, home ? id : (them.team || {}).id, home ? (them.team || {}).id : id, hAb, aAb, c.neutralSite);
      if (pv) rows.push([PI_NAME[T.pi], pv]);
      parts.push(`<h3 class="sd-h">The line${L.book ? ` <span class="muted">· ${esc(L.book)}</span>` : ''}</h3>${factTable(rows)}`);
    } else if (!far && !live) parts.push('<p class="muted">No line posted yet.</p>');
    const usFav = L ? (mlLeague(lg) ? (L.hm !== null && L.am !== null ? (home ? L.hm < L.am : L.am < L.hm) : null) : L.sp === null || L.sp === 0 ? null : home ? L.sp < 0 : L.sp > 0) : null;
    const themTeam = { id: (them.team || {}).id, team: them.team };
    const cmp = compare(T, lg, { id, team: us.team || team }, themTeam, home, usFav);
    if (cmp) parts.push(`<h3 class="sd-h">Betting trends</h3>${cmp}`);
    const lastHtml = lastGames(T, id, (us.team || team).abbreviation) + lastGames(T, themTeam.id, (them.team || {}).abbreviation);
    if (lastHtml) parts.push(`<h3 class="sd-h">Last five</h3><div class="sd-two">${lastHtml}</div>`);
    parts.push(injuries(sum), leaders(sum), standings(sum, id));
    parts.push(`<div class="sd-wx" id="sdg-wx-${i}"></div>`);
    const after = ev.filter((e) => e !== next && stateOf(e) === 'pre').slice(0, 3);
    if (after.length) {
      parts.push(`<h3 class="sd-h">Coming up</h3><ul class="sd-after">${after.map((e) => {
        const x = sides(e, id);
        return `<li>${esc(etWhen(e.date, ((e.competitions || [])[0] || {}).timeValid))} · ${x.home ? 'vs.' : 'at'} ${esc((x.them.team || {}).shortDisplayName || (x.them.team || {}).displayName || '')}${tvOf(e) ? ` <span class="muted">· ${esc(tvOf(e))}</span>` : ''}</li>`;
      }).join('')}</ul>`);
    }
    parts.push(`<div class="sd-news" id="sdg-news-${i}"></div>`);
    if (!box()) return;
    box().innerHTML = html + parts.join('');
    // The stadium forecast and the team's headlines fill in when they arrive.
    if (!far && window.BDWxSports && window.BDWxSports.oneGame) {
      window.BDWxSports.oneGame(next, lg).then((h) => {
        const w = document.getElementById(`sdg-wx-${i}`);
        if (w && h) w.innerHTML = `<h3 class="sd-h">Game-time weather</h3>${h}`;
      }).catch(() => {});
    }
    const word = team.name || (team.displayName || name).split(' ').pop();
    Promise.resolve(A().teamNews ? A().teamNews(word, 5) : '').then((h) => {
      const n = document.getElementById(`sdg-news-${i}`);
      if (n && h) n.innerHTML = `<h3 class="sd-h">${esc(word)} headlines</h3>${h}`;
    }).catch(() => {});
  }

  // ======================================================================== Weather
  async function weatherPage(view, force) {
    if (!window.BDWxSports) { view.innerHTML = `${A().sportsSub('weather')}<p class="muted">Loading…</p>`; return; }
    view.innerHTML = A().sportsSub('weather') + window.BDWxSports.shell();
    if (window.BDWxMore) await window.BDWxMore.loadPrefs().catch(() => {});
    await window.BDWxSports.fill(force);
  }

  // ======================================================================== the page and taps
  function show(view, page, force) {
    const [p, lg] = String(page || '').split('/');
    requestAnimationFrame(() => view.querySelector('.subtabs [aria-current]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' }));
    if (p === 'weather') return weatherPage(view, force);
    if (p === 'betting') {
      let league = lg;
      if (!LG_NAME[league]) { try { league = localStorage.getItem('bd-bet-league'); } catch { /* none */ } }
      if (!LG_NAME[league]) league = 'nfl';
      try { localStorage.setItem('bd-bet-league', league); } catch { /* full */ }
      return betting(view, league, force);
    }
    return gameday(view, force);
  }
  const redrawTeams = (whole) => {
    if (!lastT) return;
    const html = teamList(lastT.T, lastT.lg);
    if (whole) { const el = document.getElementById('sdt'); if (el) el.innerHTML = html; return; }
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    const now = document.getElementById('sdt-list'), fresh = tmp.querySelector('#sdt-list');
    if (now && fresh) now.replaceWith(fresh);
  };
  document.addEventListener('click', (e) => {
    const s = e.target.closest('[data-sd-sort]');
    if (s) { sortBy = s.dataset.sdSort; redrawTeams(true); return; }
    if (e.target.closest('[data-sd-all]')) { showAll = true; redrawTeams(false); return; }
    const sp = e.target.closest('[data-sp-all]');
    if (sp && lastS) {
      splitsAllShown = true;
      const tmp = document.createElement('div');
      tmp.innerHTML = splitsCard(lastS.S, lastS.lg, lastS.mine);
      sp.closest('section').replaceWith(tmp.firstElementChild);
    }
  });
  document.addEventListener('input', (e) => {
    const f = e.target.closest('[data-sd-find]');
    if (f) { filter = f.value; redrawTeams(false); }
  });

  window.BDSports = { show, _test: { lineOf, chances, powerView, sign } };
})();

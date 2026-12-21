// Barnaba Daily: Sports Desk → Betting → Betting tools. A payout calculator, a parlay calculator and an odds
// converter (American, decimal or fractional odds to the other two and the implied probability).
// Plain JavaScript, no build step. Everything runs on the phone; the inputs are kept in localStorage.
(() => {
  'use strict';

  const KEY = 'bd-bet-calc';
  const MAX_LEGS = 12;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const load = () => {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(KEY)); } catch { /* none */ }
    const d = { tool: 'payout', stake: '10', odds: '-110', pstake: '10', legs: ['-110', '-110'], conv: '+150' };
    s = { ...d, ...(s && typeof s === 'object' ? s : {}) };
    if (!Array.isArray(s.legs) || s.legs.length < 2) s.legs = d.legs;
    s.legs = s.legs.slice(0, MAX_LEGS).map(String);
    return s;
  };
  const save = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* full */ } };

  // ======================================================================== the math
  // Odds as typed → decimal odds (the total paid back per $1, stake included), or null if it can't be read.
  // "+150", "-110" and "150" are American; "5/2" or "5-2" is fractional; "2.5" is decimal.
  function toDecimal(raw) {
    const t = String(raw ?? '').trim().replace(/[−–—]/g, '-').replace(/\s+/g, '').replace(/^ev(en)?$/i, '+100');
    if (!t) return null;
    let m = t.match(/^(\d+(?:\.\d+)?)[/:](\d+(?:\.\d+)?)$/) || t.match(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/);
    if (m) {
      const n = Number(m[1]), d = Number(m[2]);
      return n > 0 && d > 0 ? 1 + n / d : null;
    }
    m = t.match(/^([+-]?)(\d+(?:\.\d+)?)$/);
    if (!m) return null;
    const v = Number(m[2]);
    if (m[1] || v >= 100) {
      if (v < 100) return null; // American odds are never between -100 and +100
      return m[1] === '-' ? 1 + 100 / v : 1 + v / 100;
    }
    return v > 1 ? v : null;
  }
  const american = (dec) => {
    if (!(dec > 1)) return '';
    const a = dec >= 2 ? (dec - 1) * 100 : -100 / (dec - 1);
    const r = Math.round(a);
    return r === 100 || r === -100 ? '+100 (even)' : r > 0 ? `+${r}` : `−${-r}`;
  };
  // The simplest fraction (denominator up to 100) that matches the profit per $1 to within half a cent.
  const fractional = (dec) => {
    if (!(dec > 1)) return '';
    const p = dec - 1;
    for (let d = 1; d <= 100; d++) {
      const n = Math.round(p * d);
      if (n > 0 && Math.abs(n / d - p) < 0.005) {
        const g = gcd(n, d);
        return `${n / g}/${d / g}`;
      }
    }
    return `${Math.round(p * 100)}/100`;
  };
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const implied = (dec) => (dec > 1 ? 100 / dec : null);
  const money = (v) => (Number.isFinite(v) ? v.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—');
  const pct = (v) => (v === null || !Number.isFinite(v) ? '—' : `${v < 1 ? v.toFixed(2) : v.toFixed(1)}%`);
  const stakeOf = (s) => { const v = parseFloat(String(s).replace(/[$,\s]/g, '')); return v > 0 ? v : null; };

  function parlay(legs) {
    const decs = legs.map(toDecimal);
    const good = decs.filter((d) => d);
    if (good.length < 2 || good.length !== decs.filter((d, i) => d || String(legs[i]).trim()).length) return { decs, dec: null };
    return { decs, dec: good.reduce((a, b) => a * b, 1) };
  }

  // ======================================================================== the page
  const oddsBox = (attrs, val, label) => `<input type="text" inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
    enterkeyhint="done" value="${esc(val)}" aria-label="${esc(label)}" placeholder="−110, 2.5 or 5/2" ${attrs}>`;
  const stakeBox = (attr, val) => `<input type="text" inputmode="decimal" autocomplete="off" value="${esc(val)}" aria-label="Bet amount" placeholder="10" ${attr}>`;

  function payoutHtml(s) {
    return `<div class="calc-grid bc-grid">
        <label>Bet amount ($)${stakeBox('data-bc="stake"', s.stake)}</label>
        <label>Odds${oddsBox('data-bc="odds"', s.odds, 'Odds')}</label>
      </div>
      <div class="calc-out" data-bc-out="payout">${payoutOut(s)}</div>`;
  }
  function payoutOut(s) {
    const dec = toDecimal(s.odds), st = stakeOf(s.stake);
    const win = dec && st ? st * (dec - 1) : NaN;
    return `<div><small>To win</small><b class="up">${money(win)}</b></div>
      <div><small>Total back</small><b>${money(dec && st ? st * dec : NaN)}</b></div>
      <div><small>Break-even</small><b>${pct(dec ? implied(dec) : null)}</b></div>
      ${s.odds && !dec ? '<p class="bc-err">Couldn’t read those odds. Try −110, +150, 2.5 or 5/2.</p>' : ''}`;
  }

  function parlayHtml(s) {
    const legs = s.legs.map((v, i) => `<div class="bc-leg"><span class="bc-n">Leg ${i + 1}</span>${oddsBox(`data-bc-leg="${i}"`, v, `Leg ${i + 1} odds`)}
        <span class="bc-ld" data-bc-ld="${i}">${legNote(v)}</span>
        ${s.legs.length > 2 ? `<button type="button" class="bc-x" data-bc-rm="${i}" aria-label="Remove leg ${i + 1}">×</button>` : '<span class="bc-x" aria-hidden="true"></span>'}</div>`).join('');
    return `<div class="calc-grid bc-grid"><label>Bet amount ($)${stakeBox('data-bc="pstake"', s.pstake)}</label></div>
      <div class="bc-legs">${legs}</div>
      ${s.legs.length < MAX_LEGS ? '<button type="button" class="btn bc-add" data-bc-add>+ Add a leg</button>' : ''}
      <div class="calc-out" data-bc-out="parlay">${parlayOut(s)}</div>`;
  }
  const legNote = (v) => { const d = toDecimal(v); return d ? `${esc(pct(implied(d)))}` : String(v).trim() ? '?' : ''; };
  function parlayOut(s) {
    const { dec } = parlay(s.legs), st = stakeOf(s.pstake);
    return `<div><small>To win</small><b class="up">${money(dec && st ? st * (dec - 1) : NaN)}</b></div>
      <div><small>Parlay odds</small><b>${dec ? esc(american(dec).replace(' (even)', '')) : '—'}</b></div>
      <div><small>Chance all hit</small><b>${pct(dec ? implied(dec) : null)}</b></div>
      <p class="bc-sub">${dec ? `Total back ${esc(money(st ? st * dec : NaN))} · decimal ${esc(dec.toFixed(2))}. ` : 'Fill in at least two legs. '}The chance is what the odds imply, with the book’s cut still in each leg.</p>`;
  }

  function convHtml(s) {
    return `<div class="calc-grid bc-grid"><label class="bc-wide">Odds, in any format${oddsBox('data-bc="conv"', s.conv, 'Odds to convert')}</label></div>
      <div class="calc-out bc-four" data-bc-out="conv">${convOut(s)}</div>`;
  }
  function convOut(s) {
    const dec = toDecimal(s.conv);
    return `<div><small>American</small><b>${dec ? esc(american(dec).replace(' (even)', '')) : '—'}</b></div>
      <div><small>Decimal</small><b>${dec ? esc(dec.toFixed(2)) : '—'}</b></div>
      <div><small>Fractional</small><b>${dec ? esc(fractional(dec)) : '—'}</b></div>
      <div><small>Implied chance</small><b class="up">${pct(dec ? implied(dec) : null)}</b></div>
      ${s.conv && !dec ? '<p class="bc-err">Couldn’t read those odds. Try −110, +150, 2.5 or 5/2.</p>' : ''}`;
  }

  const TOOLS = [['payout', 'Payout'], ['parlay', 'Parlay'], ['conv', 'Odds converter']];
  const WHY = {
    payout: 'What a single bet pays. Break-even is how often a bet at these odds has to win to come out even.',
    parlay: 'Every leg has to win. The legs’ decimal odds multiply together.',
    conv: 'Type odds the way a book shows them: −110 or +150 (American), 2.50 (decimal) or 3/2 (fractional).',
  };
  function body(s) {
    const t = s.tool;
    return `<p class="mk-why">${WHY[t]}</p>${t === 'parlay' ? parlayHtml(s) : t === 'conv' ? convHtml(s) : payoutHtml(s)}`;
  }
  function html() {
    const s = load();
    if (!WHY[s.tool]) s.tool = 'payout';
    return `<section class="wxd-card bc" id="bc" aria-label="Betting tools"><h2 class="sc label">Betting tools</h2>
      <div class="seg sd-sort" role="tablist" aria-label="Tools">${TOOLS.map(([k, l]) => `<button type="button" role="tab" data-bc-tool="${k}" aria-selected="${s.tool === k}">${l}</button>`).join('')}</div>
      <div id="bc-body">${body(s)}</div>
      <p class="wxd-src">Math only, worked out on this phone. For information, not betting advice.</p></section>`;
  }

  // ======================================================================== taps and typing
  const redraw = (s, focusSel) => {
    const el = document.getElementById('bc-body');
    if (!el) return;
    el.innerHTML = body(s);
    const sec = document.getElementById('bc');
    sec.querySelectorAll('[data-bc-tool]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.bcTool === s.tool)));
    if (focusSel) el.querySelector(focusSel)?.focus();
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#bc')) return;
    const s = load();
    const t = e.target.closest('[data-bc-tool]');
    if (t) { s.tool = t.dataset.bcTool; save(s); redraw(s); return; }
    if (e.target.closest('[data-bc-add]') && s.legs.length < MAX_LEGS) {
      s.legs.push(''); save(s); redraw(s, `[data-bc-leg="${s.legs.length - 1}"]`); return;
    }
    const rm = e.target.closest('[data-bc-rm]');
    if (rm && s.legs.length > 2) { s.legs.splice(Number(rm.dataset.bcRm), 1); save(s); redraw(s); }
  });
  // Typing updates only the answers, so the box being typed in keeps its place and the keyboard stays up.
  document.addEventListener('input', (e) => {
    const f = e.target.closest('#bc [data-bc], #bc [data-bc-leg]');
    if (!f) return;
    const s = load();
    if (f.dataset.bc) s[f.dataset.bc] = f.value;
    else { s.legs[Number(f.dataset.bcLeg)] = f.value; const n = document.querySelector(`[data-bc-ld="${f.dataset.bcLeg}"]`); if (n) n.innerHTML = legNote(f.value); }
    save(s);
    const out = document.querySelector(`[data-bc-out="${s.tool}"]`);
    if (out) out.innerHTML = s.tool === 'parlay' ? parlayOut(s) : s.tool === 'conv' ? convOut(s) : payoutOut(s);
  });

  window.BDBetCalc = { html, _test: { toDecimal, american, fractional, implied, parlay } };
})();

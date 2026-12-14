// Reader copies of saved stories (Phase 5): the story's paragraphs as plain text, for reading offline.
// Never for paywalled stories: those keep only the headline, summary and a link out.
// HTMLRewriter streams the page through Cloudflare's native parser, so this stays light on CPU.

const UA = 'Mozilla/5.0 (compatible; BarnabaDaily/1.0; personal read-later copy)';
// Outlets that sell subscriptions. We never copy their text, even if the page lets us.
const PAYWALLED = /(^|\.)(wsj\.com|nytimes\.com|ft\.com|bloomberg\.com|washingtonpost\.com|theathletic\.com|economist\.com|barrons\.com|theinformation\.com|businessinsider\.com|newyorker\.com|wired\.com|theatlantic\.com|baltimoresun\.com|thebaltimorebanner\.com|shankennewsdaily\.com|marketwatch\.com|seekingalpha\.com|investors\.com|morningstar\.com|pff\.com|subvertadown\.com)$/;
const JUNK = /^(advertisement|subscribe|sign up|newsletter|read more|related:|share this|©|copyright|follow us|click here|we use cookies|this site uses)/i;
const MAX_PARAS = 80;
const MAX_CHARS = 40000;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', mdash: '—', ndash: '–', hellip: '…' };
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export async function makeReader(url) {
  const fetched_at = Math.floor(Date.now() / 1000);
  let host;
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return { status: 'unavailable', fetched_at }; }
  if (PAYWALLED.test(host)) return { status: 'paywalled', fetched_at };
  if (host === 'news.google.com') return { status: 'unavailable', note: 'google', fetched_at };

  let res;
  try {
    res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
  } catch {
    return { status: 'unavailable', fetched_at };
  }
  if (!res.ok || !(res.headers.get('content-type') || '').includes('html')) return { status: 'unavailable', fetched_at };

  const inArticle = [], all = [];
  let locked = false;
  let ld = '';
  const collector = (list) => {
    let cur = null;
    return {
      element(el) {
        cur = { t: '' };
        list.push(cur);
      },
      text(chunk) { if (cur && list.length < 400) cur.t += chunk.text; },
    };
  };
  const rewriter = new HTMLRewriter()
    .on('meta[property="article:content_tier"]', { element(el) { if (/locked|metered/i.test(el.getAttribute('content') || '')) locked = true; } })
    .on('script[type="application/ld+json"]', { text(c) { if (ld.length < 50000) ld += c.text; } })
    .on('article p', collector(inArticle))
    .on('main p', collector(inArticle))
    .on('p', collector(all));
  // Read through the whole page (the handlers above collect as it streams).
  await rewriter.transform(res).arrayBuffer();

  if (locked || /"isAccessibleForFree"\s*:\s*(false|"false"|"False")/.test(ld)) return { status: 'paywalled', fetched_at };

  const clean = (list) => {
    const out = [];
    const seen = new Set();
    let chars = 0;
    for (const p of list) {
      const t = decode(p.t).replace(/\s+/g, ' ').trim();
      if (t.length < 40 || JUNK.test(t) || seen.has(t)) continue;
      seen.add(t);
      out.push(t);
      chars += t.length;
      if (out.length >= MAX_PARAS || chars >= MAX_CHARS) break;
    }
    return { out, chars };
  };
  let best = clean(inArticle);
  if (best.chars < 600) best = clean(all);
  if (best.chars < 400) return { status: 'unavailable', fetched_at }; // probably built by JavaScript, or behind a login
  return { status: 'ok', paragraphs: best.out, fetched_at, final_url: res.url !== url ? res.url : undefined };
}

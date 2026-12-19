// Markets → Tools: ticker lookup. Yahoo Finance's public chart and search answers, passed straight through to the
// phone (no parsing), so the Worker stays far under the free plan's 10 ms of CPU. The phone draws the chart.
const YAHOO = 'https://query1.finance.yahoo.com';
const UA = { 'user-agent': 'Mozilla/5.0 (BarnabaDaily personal news app)' };
const RANGES = { '1mo': '1d', '6mo': '1d', '1y': '1d', '5y': '1wk', ytd: '1d' };

// GET /api/markets/chart?symbol=SAM&range=1y    GET /api/markets/search?q=boston%20beer
export async function marketsProxy(url) {
  const kind = url.pathname.split('/')[3];
  const p = url.searchParams;
  let target;
  if (kind === 'chart') {
    const sym = (p.get('symbol') || '').toUpperCase();
    const range = p.get('range') || '1y';
    if (!/^[\^A-Z0-9.=-]{1,15}$/.test(sym) || !RANGES[range]) return bad('bad_symbol');
    target = `${YAHOO}/v8/finance/chart/${encodeURIComponent(sym)}?range=${range}&interval=${RANGES[range]}&events=div`;
  } else if (kind === 'search') {
    const q = (p.get('q') || '').trim();
    if (!q || q.length > 40) return bad('bad_query');
    target = `${YAHOO}/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0&listsCount=0`;
  } else return null;
  const res = await fetch(target, { headers: UA, cf: { cacheTtl: kind === 'chart' ? 300 : 3600, cacheEverything: true } });
  if (!res.ok) return bad('upstream', 502);
  return new Response(res.body, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${kind === 'chart' ? 300 : 3600}` },
  });
}

function bad(error, status = 400) {
  return new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
}

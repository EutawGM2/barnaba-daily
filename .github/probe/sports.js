const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve('public');
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/json' };
const ESPN = { nfl: 'football/nfl', ncaaf: 'football/college-football', mlb: 'baseball/mlb' };
http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/api/sports/scoreboard') {
    const lg = u.searchParams.get('league'); u.searchParams.delete('league');
    const eu = `https://site.api.espn.com/apis/site/v2/sports/${ESPN[lg]}/scoreboard?${u.searchParams}`;
    const r = await fetch(eu, { headers: { 'user-agent': 'BarnabaDaily/1.0 (personal news app)' } });
    console.log('ESPN', r.status, eu);
    s.writeHead(r.status, { 'content-type': 'application/json' }); return s.end(await r.text());
  }
  if (u.pathname === '/api/watchlists') { s.writeHead(200); return s.end(JSON.stringify({ lists: { nfl: ['Baltimore Ravens'], mlb: ['Baltimore Orioles'] } })); }
  if (u.pathname === '/api/weather/prefs') { s.writeHead(200); return s.end(JSON.stringify({ prefs: { golf: [{ name: 'Test course', lat: 39.0, lon: -76.6 }] } })); }
  if (u.pathname === '/api/weather/place') { s.writeHead(200); return s.end(JSON.stringify({ place: { name: 'Annapolis, MD', lat: 38.98, lon: -76.49 } })); }
  if (u.pathname.startsWith('/api/')) { s.writeHead(200); return s.end('{}'); }
  const f = path.join(root, u.pathname === '/' ? 'index.html' : u.pathname);
  if (!f.startsWith(root) || !fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(8799, async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('requestfailed', (r) => errs.push('FAILED ' + r.url().slice(0, 120)));
  await p.goto('http://localhost:8799/#weather/sports');
  await p.waitForSelector('#wxs .wxd-card', { timeout: 60000 });
  await p.waitForTimeout(3000);
  console.log('SECTIONS', await p.locator('#wxs .wxd-card > h2').allInnerTexts());
  for (const g of await p.locator('.wxs-game').allInnerTexts()) console.log('GAME', g.replace(/\s+/g, ' ').slice(0, 900));
  for (const m of await p.locator('#wxs p.muted').allInnerTexts()) console.log('NOTE', m);
  console.log('ERRORS', JSON.stringify(errs));
  await b.close(); process.exit(0);
});

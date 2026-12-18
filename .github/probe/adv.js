const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve('public');
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png' };
let prefs = {};
http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/api/weather/place') { s.writeHead(200); return s.end(JSON.stringify({ place: { name: 'Severna Park, MD', lat: 39.07, lon: -76.55 } })); }
  if (u.pathname === '/api/weather/drought') {
    const r = await fetch(`https://usdmdataservices.unl.edu/api/CountyStatistics/GetDroughtSeverityStatisticsByAreaPercent?aoi=${u.searchParams.get('fips')}&startdate=11/10/2026&enddate=12/18/2026&statisticsType=1`, { headers: { accept: 'application/json' } });
    s.writeHead(200, { 'content-type': 'application/json' }); return s.end(await r.text());
  }
  if (u.pathname === '/api/weather/prefs') {
    if (q.method === 'POST') { let b = ''; for await (const c of q) b += c; prefs = JSON.parse(b).prefs; }
    s.writeHead(200); return s.end(JSON.stringify({ prefs }));
  }
  if (u.pathname.startsWith('/api/')) { s.writeHead(200); return s.end('{}'); }
  const f = path.join(root, u.pathname === '/' ? 'index.html' : u.pathname);
  if (!f.startsWith(root) || !fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(8799, async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('response', (r) => { if (r.status() >= 400) errs.push(`${r.status()} ${r.url().slice(0, 140)}`); });
  await p.goto('http://localhost:8799/#weather/advanced');
  await p.waitForSelector('.wxv-models', { timeout: 60000 }); await p.waitForTimeout(3000);
  console.log('MODELS', (await p.locator('#wxv').innerText()).replace(/\s+/g, ' '));
  for (let i = 1; i < 7; i++) { await p.click(`[data-wxv-day="${i}"]`); console.log('DAY', i, (await p.locator('.wxv-conf').innerText()).replace(/\s+/g, ' '), '|', (await p.locator('#wxv .wxa-notes, #wxv .muted').first().innerText()).replace(/\s+/g, ' ').slice(0, 400)); }
  await p.click('[data-wxv-sec="accuracy"]'); await p.waitForSelector('.wxv-acc, #wxv section p.muted', { timeout: 60000 });
  console.log('ACC', (await p.locator('#wxv').innerText()).replace(/\s+/g, ' '));
  const t = Date.now();
  await p.click('[data-wxv-sec="history"]'); await p.waitForSelector('.wxv-hist', { timeout: 120000 }); await p.waitForTimeout(4000);
  console.log('HIST after', Math.round((Date.now() - t) / 1000), 's', (await p.locator('#wxv').innerText()).replace(/\s+/g, ' '));
  await p.fill('[data-wxv-look] input', '2016-01-23'); await p.click('[data-wxv-look] button');
  await p.waitForSelector('[data-wxv-save]', { timeout: 90000 }).catch(() => {});
  console.log('LOOK', (await p.locator('#wxv-look').innerText()).replace(/\s+/g, ' '));
  await p.waitForTimeout(20000);
  await p.fill('[data-wxv-look] input', '2009-12-19'); await p.click('[data-wxv-look] button');
  await p.waitForSelector('[data-wxv-save]', { timeout: 90000 }).catch(() => {});
  console.log('LOOK2', (await p.locator('#wxv-look').innerText()).replace(/\s+/g, ' '));
  console.log('ERRORS', JSON.stringify(errs));
  await b.close(); process.exit(0);
});

const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve('public');
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png' };
http.createServer((q, s) => {
  const u = new URL(q.url, 'http://x');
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
  await p.goto('http://localhost:8799/#weather/travel');
  await p.waitForSelector('.wxt-chips', { timeout: 60000 });
  for (const d of ['Ocean City', 'Philadelphia', 'Frederick']) {
    await p.click(`[data-wxt-go*="${d}"]`);
    await p.waitForSelector('.wxt-route, #wxt-out p.muted:not(:empty)', { timeout: 60000 });
    await p.waitForTimeout(1500);
    console.log('TRIP', d, (await p.locator('#wxt-out').innerText()).replace(/\s+/g, ' ').slice(0, 1800));
  }
  await p.selectOption('[data-wxt-leave] select', '+3'); await p.waitForTimeout(800);
  console.log('LATER', (await p.locator('#wxt-out').innerText()).replace(/\s+/g, ' ').slice(0, 300));
  console.log('ERRORS', JSON.stringify(errs));
  await b.close(); process.exit(0);
});
